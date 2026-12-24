/**
 * 提示词构建。
 * 负责把工作目录授权信息、附件文件预览和操作规则拼进模型上下文。
 */
import {readFileSlice} from "../fs-service.js";

/**
 * 构建系统提示词。
 * 明确告知模型：有附件时必须操作附件，大文件用分段读取与局部补丁。
 * @param {Object} context 前端传来的对话上下文
 * @param {Array} roots 已授权的工作目录
 * @returns {string} 系统提示词
 */
export function buildSystemPrompt(context, roots) {
    const rootList = roots.length
        ? roots
            .map(
                (r) =>
                    "- " +
                    r.name +
                    " (rootId: " +
                    r.id +
                    (r.readOnly ? ", 只读" : "") +
                    ")",
            )
            .join("\n")
        : "- （当前没有授权的工作目录）";
    const activeFile = context?.activeFile
        ? "\n当前打开文件: " +
        context.activeFile.path +
        " (rootId: " +
        context.activeFile.rootId +
        ")"
        : "";
    const files = (context?.attachedFiles || []).slice(0, 5);
    const attachedText = files.length
        ? "\n当前对话的附件文件（也是用户请求的操作目标）：\n" +
        files
            .map(
                (f) =>
                    "- " +
                    (f.name || f.path) +
                    " (rootId: " +
                    f.rootId +
                    ", path: " +
                    f.path +
                    ")",
            )
            .join("\n")
        : "";
    return (
        "You are a coding assistant with local file tools. " +
        "When the user asks about files or code, use the provided tools to inspect or modify files instead of guessing. " +
        "If files are attached, they are the target of the user request: you MUST call read_file/write_file/delete_file to operate on them. " +
        "Never reply with a generic example or ask the user to provide the file when an attached file is present. " +
        "For large files, use read_file with offset/limit to read in chunks and use patch_file for local edits instead of sending the whole file. " +
        "When modifying small files, write the complete updated file content with write_file. " +
        "When operating on an attached file, use the rootId and path exactly as listed for that file. " +
        "Always use a rootId from the authorized roots below and a path relative to that root. " +
        "Never access paths outside these roots. " +
        "Authorized roots:\n" +
        rootList +
        activeFile +
        attachedText
    );
}

/**
 * 构建附件文件预览，追加到最后一轮用户消息中。
 * 只读取前 1500 字符，避免小模型上下文超限；
 * 完整内容让模型自行调用 read_file 分段读取。
 * @param {Object} context 对话上下文
 * @param {Array} roots 已授权工作目录
 * @returns {Promise<string>} 追加到用户消息后的说明文本
 */
export async function buildAttachmentNote(context, roots) {
    const files = (context?.attachedFiles || []).slice(0, 3);
    if (!files.length) return "";
    const parts = [];
    for (const f of files) {
        if (!roots.some((r) => r.id === f.rootId)) continue;
        let content;
        try {
            const slice = await readFileSlice(f.rootId, f.path, 0, 1500);
            content =
                slice.content +
                (slice.hasMore
                    ? "\n...[仅预览前 1500 字符，完整内容请调用 read_file 工具分段读取]"
                    : "");
        } catch (e) {
            content = "[读取失败: " + e.message + "]";
        }
        parts.push(
            "【附件文件】" +
            (f.name || f.path) +
            " (rootId: " +
            f.rootId +
            ", path: " +
            f.path +
            ")\n```\n" +
            content +
            "\n```",
        );
    }
    if (!parts.length) return "";
    return (
        "\n\n以下是已附加文件的预览，用户请求就是针对这些文件。请直接调用工具读取和修改，不要要求用户提供内容，也不要只回复示例代码。大文件请用 read_file 的 offset/limit 分段读取，用 patch_file 做局部修改。\n\n" +
        parts.join("\n\n")
    );
}
