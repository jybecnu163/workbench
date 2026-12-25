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

        // 工具调用可能多轮：模型调用 -> 执行 -> 结果回传 -> 模型继续
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            if (isAborted?.()) {
                res.end()
                return
            }
            const { content, toolCalls } = await streamOnce(conversation, chosen, send, isAborted)
            toolRounds = round + 1

            if (!toolCalls.length) {
                // 兜底一：模型只输出了完整代码块，需显式开启开关且仅对附件目标生效
                const code = extractCodeBlock(content)
                if (
                    AI_CODEBLOCK_FALLBACK &&
                    context?.attachedFiles?.length &&
                    ACTION_RE.test(messages[messages.length - 1]?.content || '') &&
                    code.length > 200
                ) {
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

                // 兜底二：强制再试一轮，明确要求调用工具而不是解释
                if (
                    !forcedWrite &&
                    context?.attachedFiles?.length &&
                    ACTION_RE.test(messages[messages.length - 1]?.content || '')
                ) {
                    forcedWrite = true
                    conversation.push({
                        role: 'system',
                        content:
                            '用户要求修改附件文件。你必须立即调用 write_file 或 patch_file 工具实际修改文件；大文件请用 patch_file 做局部替换。不要只输出解释或示例代码。',
                    })
                    continue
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
                if (result.pendingProposal) {
                    // 破坏性操作不直接落盘，把提案推给前端等待用户确认
                    send('proposal', proposalPayload(result.proposal))
                    conversation.push({
                        role: 'tool',
                        content: JSON.stringify({
                            ok: false,
                            pendingProposal: true,
                            message: '该操作需要用户确认，已生成待确认提案',
                        }),
                    })
                } else {
                    send('tool_result', {
                        ok: result.ok,
                        summary: result.ok ? label + ' 完成' : label + ' 失败：' + result.error,
                    })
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
