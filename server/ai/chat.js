/**
 * AI 对话编排。
 * 负责授权校验、上下文拼装、工具调用循环与兜底逻辑，
 * 最终通过 SSE 把思考、回答和工具执行过程流式返回给前端。
 */
import { getRoot } from '../workspace.js'
import { ACTION_RE, AI_CODEBLOCK_FALLBACK, MAX_TOOL_ROUNDS } from '../config.js'
import { AbortError, createSender, listModels, streamOnce } from './ollama.js'
import {
    buildAttachmentNote,
    buildDirNote,
    buildGitNote,
    buildRootNote,
    buildSearchNote,
    buildSystemPrompt,
    buildTerminalNote,
} from './prompts.js'
import { extractCodeBlock, parseArgs } from './parsers.js'
import { actionLabel, executeTool, resolveTarget } from './tools.js'
import { createProposal } from './proposals.js'
import { validateCommand } from './run-command.js'
import { claimsFileWritten, parsePathLabeledBlocks } from './write-fallback.js'
import { extractOpenQuery, findFilesForOpen } from './open-file.js'
import { logAiCall } from '../logger.js'

/**
 * 根据前端上下文找出真正允许 AI 访问的工作目录。
 * 前端传来的 includeInAI 只是请求，后端再次从 workspace 读取真实配置。
 * @param {Object} context 对话上下文
 * @returns {Promise<Array>} 授权工作目录列表
 */
export async function authorizedRoots(context) {
    const ids = (context?.roots || []).filter(r => r.includeInAI).map(r => r.id)
    if (!ids.length) return []
    const roots = await Promise.all(ids.map(id => getRoot(id)))
    const allowed = roots.filter(r => r && r.includeInAI !== false)
    // @root 指定的工作区仅调整排序，不绕过授权与只读判定
    const priority = Array.isArray(context?.priorityRoots) ? context.priorityRoots : []
    return allowed.sort((a, b) => {
        const ia = priority.indexOf(a.id)
        const ib = priority.indexOf(b.id)
        return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib)
    })
}

/**
 * 处理一次 /api/ai/chat 请求。
 * 核心流程：选模型 -> 构建上下文 -> 多轮工具调用 -> 返回最终回答。
 * @param {Object} body 请求体 {messages, context, model}
 * @param {Object} res Express 响应对象
 * @param {Function} [isAborted] 中止检查回调
 */
export async function chatStream({ messages, context, model }, res, isAborted) {
    const send = createSender(res)
    const started = Date.now()
    let toolRounds = 0

    // 未指定模型时使用本地第一个可用模型
    let chosen = model
    let modelsError = ''
    if (!chosen) {
        const info = await listModels()
        chosen = info.models[0]?.name
        modelsError = info.error
    }
    if (!chosen) {
        send('error', {
            message: modelsError || 'Ollama 中没有可用模型，请先执行 ollama pull <模型名>',
        })
        res.end()
        return
    }

    try {
        if (isAborted?.()) {
            res.end()
            return
        }
        const roots = await authorizedRoots(context)

        // `@run <命令>`：用户显式请求，先校验白名单并生成待确认提案，确认后才执行
        if (context?.runCommand) {
            const rc = context.runCommand
            const root = roots.find(r => r.id === rc.rootId)
            try {
                validateCommand(rc.command, root)
                const proposal = createProposal({
                    name: 'run_command',
                    args: { rootId: root.id, command: rc.command },
                    rootId: root.id,
                    relPath: '',
                    reason: '执行命令',
                    diff: '$ ' + rc.command + '\n（工作目录：' + root.name + '）',
                })
                send('tool_call', {
                    name: 'run_command',
                    args: { rootId: root.id, command: rc.command },
                    summary: '执行命令 ' + rc.command,
                })
                send('proposal', proposalPayload(proposal))
            } catch (e) {
                send('tool_result', { ok: false, summary: '命令被拒绝：' + e.message })
            }
            send('done', { model: chosen })
            res.end()
            return
        }

        const lastUserText = messages[messages.length - 1]?.content || ''

        // 「找到并打开某文件」：确定性直查，单命中直接打开，多命中返回候选列表，避免小模型漏调工具
        const openQuery = extractOpenQuery(lastUserText)
        if (openQuery && roots.length && !ACTION_RE.test(lastUserText)) {
            const matches = await findFilesForOpen(roots, openQuery)
            if (matches.length) {
                send('tool_call', {
                    name: 'open_file',
                    args: { query: openQuery },
                    summary: '查找文件 ' + openQuery,
                })
                emitOpenFile(send, matches)
                send('tool_result', {
                    ok: true,
                    summary:
                        matches.length === 1
                            ? '已在编辑区打开 ' + matches[0].path
                            : '找到 ' + matches.length + ' 个匹配文件，请在下方列表中选择',
                })
                send('done', { model: chosen })
                logAiCall({ model: chosen, durationMs: Date.now() - started, toolRounds: 0, ok: true })
                res.end()
                return
            }
        }

        const apiMessages = [...messages]

        // 把附件预览与引用目录摘要注入最后一轮用户消息，强化“操作目标”的指向
        const notes = []
        if (context?.attachedFiles?.length) notes.push(await buildAttachmentNote(context, roots))
        if (context?.attachedDirs?.length) notes.push(await buildDirNote(context, roots))
        if (context?.priorityRoots?.length) notes.push(await buildRootNote(context, roots))
        if (context?.git) notes.push(await buildGitNote(context, roots))
        notes.push(buildSearchNote(context, roots))
        notes.push(buildTerminalNote(context))
        const note = notes.filter(Boolean).join('')
        if (note) {
            const last = apiMessages[apiMessages.length - 1]
            if (last?.role === 'user') {
                apiMessages[apiMessages.length - 1] = {
                    ...last,
                    content: last.content + note,
                }
            }
        }
        const conversation = [{ role: 'system', content: buildSystemPrompt(context, roots) }, ...apiMessages]

        let hasRead = false
        let hasWrite = false
        let forcedWrite = false
        const wantsWrite = ACTION_RE.test(lastUserText)
        const writableRoot = roots.find(r => !r.readOnly) || null

        /** 为模型文本中的「路径标注 + 代码块」生成 write_file 提案，返回生成数量 */
        const emitProposalsFromBlocks = async blocks => {
            if (!writableRoot) return 0
            let count = 0
            for (const { path, content } of blocks.slice(0, 20)) {
                if (isAborted?.()) break
                const args = { rootId: writableRoot.id, path, content }
                send('tool_call', {
                    name: 'write_file',
                    args,
                    summary: '写入文件 ' + path,
                })
                const result = await executeTool('write_file', args, roots, context)
                if (result?.pendingProposal) {
                    send('proposal', proposalPayload(result.proposal))
                    count++
                }
            }
            return count
        }

        // 工具调用可能多轮：模型调用 -> 执行 -> 结果回传 -> 模型继续
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            if (isAborted?.()) {
                res.end()
                return
            }
            const { content, toolCalls } = await streamOnce(conversation, chosen, send, isAborted)
            toolRounds = round + 1

            if (!toolCalls.length) {
                // 兜底一：模型没有调用工具，却输出了「路径标注 + 代码块」——解析为 write_file 提案，
                // 不依赖附件文件，覆盖「在每个目录下创建文件」这类新建场景
                const labeled = wantsWrite ? parsePathLabeledBlocks(content) : []
                let fallbackProposals = 0
                if (labeled.length && writableRoot) {
                    fallbackProposals = await emitProposalsFromBlocks(labeled)
                    if (fallbackProposals > 0) {
                        hasWrite = true
                        send('tool_result', {
                            ok: true,
                            summary:
                                '已从回复中的代码块生成 ' +
                                fallbackProposals +
                                ' 个写入提案，请在上方确认后文件才会真正写入磁盘',
                        })
                        conversation.push({ role: 'assistant', content })
                        conversation.push({
                            role: 'tool',
                            content: JSON.stringify({
                                ok: false,
                                pendingProposal: true,
                                message: '已生成待确认写入提案，文件尚未写入磁盘，不要声称文件已创建',
                            }),
                        })
                        send('done', { model: chosen })
                        logAiCall({
                            model: chosen,
                            durationMs: Date.now() - started,
                            toolRounds,
                            ok: true,
                        })
                        res.end()
                        return
                    }
                }

                // 兜底二：模型只输出了完整代码块，需显式开启开关且仅对附件目标生效
                const code = extractCodeBlock(content)
                if (AI_CODEBLOCK_FALLBACK && context?.attachedFiles?.length && wantsWrite && code.length > 200) {
                    const file = context.attachedFiles[0]
                    const root = roots.find(r => r.id === file.rootId)
                    if (root) {
                        if (isAborted?.()) {
                            res.end()
                            return
                        }
                        send('tool_call', {
                            name: 'write_file',
                            args: { rootId: file.rootId, path: file.path },
                            summary: '写入文件 ' + file.path,
                        })
                        const result = await executeTool(
                            'write_file',
                            { rootId: file.rootId, path: file.path, content: code },
                            roots,
                            context
                        )
                        send('tool_result', {
                            ok: result.ok,
                            summary: result.ok
                                ? '写入文件 ' + file.path + ' 完成'
                                : '写入文件 ' + file.path + ' 失败：' + result.error,
                        })
                        conversation.push({ role: 'assistant', content })
                        conversation.push({
                            role: 'tool',
                            content: JSON.stringify(result),
                        })
                        if (result.ok) {
                            hasWrite = true
                            continue
                        }
                    }
                }

                // 兜底三：强制再试一轮，明确要求调用工具而不是打印内容（不依赖附件）
                if (!forcedWrite && wantsWrite && roots.length > 0) {
                    forcedWrite = true
                    conversation.push({
                        role: 'system',
                        content:
                            '用户要求创建或修改文件。你必须立即调用 write_file（新建/覆盖）或 patch_file（局部修改）工具实际写入文件，并为每个目标文件单独调用一次。' +
                            '不要在回复中打印文件内容并声称「已创建/已写入/已保存」——打印代码块不会创建磁盘文件。' +
                            '写操作会生成待确认提案，调用工具后应告知用户「已生成待确认提案，请确认」，而不是「文件已创建」。',
                    })
                    continue
                }

                // 兜底四：声称已创建但全程未实际落盘时，给出明确提示避免误导
                if (wantsWrite && roots.length > 0 && claimsFileWritten(content) && !hasWrite) {
                    send('tool_result', {
                        ok: false,
                        summary: '检测到回复声称文件已创建，但未实际调用写工具；文件尚未写入磁盘，请确认授权目录或重试',
                    })
                }

                send('done', { model: chosen })
                logAiCall({
                    model: chosen,
                    durationMs: Date.now() - started,
                    toolRounds,
                    ok: true,
                })
                res.end()
                return
            }

            // 规范化工具调用，并解析出真正要操作的 rootId/path
            const calls = toolCalls.map((c, i) => ({
                id: c.id || 'tool_' + round + '_' + i,
                name: c.function?.name || c.name || '',
                args: parseArgs(c.function?.arguments || c.arguments),
            }))
            const prepared = calls.map(call => {
                const { rootId, relPath } = resolveTarget(call.args, roots, context?.attachedFiles)
                const displayArgs = {
                    ...call.args,
                    rootId: rootId || call.args.rootId,
                    path: relPath || call.args.path,
                }
                return { call, displayArgs }
            })

            // 按 Ollama 要求：先放 assistant 的 tool_calls，再放工具结果
            conversation.push({
                role: 'assistant',
                content,
                tool_calls: prepared.map(({ call, displayArgs }) => ({
                    id: call.id,
                    function: { name: call.name, arguments: displayArgs },
                })),
            })

            for (const { call, displayArgs } of prepared) {
                if (isAborted?.()) {
                    res.end()
                    return
                }
                const label = actionLabel(call.name, displayArgs)
                // 执行前先发事件，让界面实时显示“正在执行”
                send('tool_call', {
                    name: call.name,
                    args: displayArgs,
                    summary: label,
                })
                const result = await executeTool(call.name, call.args, roots, context)
                if (call.name === 'open_file' && result.ok) {
                    emitOpenFile(send, result.matches, call.args.line)
                }
                if (result.pendingProposal) {
                    // 破坏性操作不直接落盘，把提案推给前端等待用户确认
                    send('proposal', proposalPayload(result.proposal))
                    conversation.push({
                        role: 'tool',
                        content: JSON.stringify({
                            ok: false,
                            pendingProposal: true,
                            message:
                                '该操作需要用户确认，已生成待确认提案，文件尚未写入磁盘；' +
                                '必须告知用户「已生成待确认提案，请确认」，绝不能声称文件已创建或已写入',
                        }),
                    })
                } else {
                    let summary = result.ok ? label + ' 完成' : label + ' 失败：' + result.error
                    if (call.name === 'open_file' && result.ok) {
                        summary =
                            result.matches.length === 1
                                ? '已在编辑区打开 ' + result.matches[0].path
                                : '找到 ' + result.matches.length + ' 个匹配文件，请在下方列表中选择'
                    }
                    send('tool_result', { ok: result.ok, summary })
                    conversation.push({ role: 'tool', content: JSON.stringify(result) })
                }
                if (call.name === 'read_file') hasRead = true
                if (call.name === 'write_file' || call.name === 'patch_file' || call.name === 'delete_file') {
                    hasWrite = true
                }
            }

            // 兜底三：只读不写时，追加提示要求模型立即写文件
            if (
                context?.attachedFiles?.length &&
                hasRead &&
                !hasWrite &&
                round < MAX_TOOL_ROUNDS - 1 &&
                ACTION_RE.test(messages[messages.length - 1]?.content || '')
            ) {
                conversation.push({
                    role: 'system',
                    content:
                        '请根据读取到的文件内容，直接调用 write_file 或 patch_file 修改附件文件，不要只在对话中给出示例代码。',
                })
            }
        }
        send('error', { message: '工具调用轮次达到上限，已停止' })
        logAiCall({
            model: chosen,
            durationMs: Date.now() - started,
            toolRounds,
            ok: false,
            error: 'tool round limit',
        })
    } catch (e) {
        if (e instanceof AbortError || isAborted?.()) {
            logAiCall({
                model: chosen,
                durationMs: Date.now() - started,
                toolRounds,
                ok: false,
                error: 'aborted',
            })
            res.end()
            return
        }
        send('error', { message: e.message })
        logAiCall({
            model: chosen,
            durationMs: Date.now() - started,
            toolRounds,
            ok: false,
            error: e.message,
        })
    }
    res.end()
}

/** 推送 open_file 事件：单文件直接打开，多文件返回候选列表 */
function emitOpenFile(send, matches, line) {
    if (!matches?.length) return
    if (matches.length === 1) {
        const m = matches[0]
        const jump = Number(line)
        send('open_file', {
            mode: 'open',
            rootId: m.rootId,
            path: m.path,
            ...(Number.isInteger(jump) && jump > 0 ? { line: jump } : {}),
        })
    } else {
        send('open_file', {
            mode: 'choose',
            files: matches.map(m => ({
                rootId: m.rootId,
                rootName: m.rootName,
                path: m.path,
                name: m.name,
            })),
        })
    }
}

/** 构造推送给前端的提案摘要（不含完整 args.content，减小体积） */
function proposalPayload(p) {
    return {
        id: p.id,
        name: p.name,
        rootId: p.rootId,
        relPath: p.relPath,
        reason: p.reason,
        summary: p.summary,
        diff: p.diff,
        hunks: p.hunks || [],
    }
}
