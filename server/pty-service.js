/**
 * 本地 PTY 终端会话服务。
 * 使用 node-pty 以当前进程用户身份启动本机 shell，不拼接任何用户命令，
 * 因此进程身份与权限边界和文件 API 完全一致（仅 127.0.0.1 可访问）。
 */
import pty from 'node-pty'
import os from 'os'
import fs from 'fs/promises'
import {getWorkspace} from './workspace.js'
import {getTerminalState} from './terminal-state.js'

/**
 * 选择本机默认 shell 及其启动参数。
 * Windows 优先 PowerShell（原生支持 OSC 7 与 UTF-8），不可用时回退 cmd.exe。
 */
function shellLaunch() {
    if (process.platform === 'win32') {
        return {shell: 'powershell.exe', args: ['-NoLogo'], fallback: 'cmd.exe'}
    }
    const shell =
        process.env.SHELL ||
        (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
    return {shell, args: ['-l'], fallback: '/bin/sh'}
}

/**
 * 构造 OSC 7 prompt hook，让 shell 在每次提示符输出时上报当前工作目录。
 * 仅对常见 shell 注入，避免影响用户自定义提示符之外的行为。
 * @param {string} shellPath shell 可执行文件路径或名称
 * @returns {string} 注入到 PTY 的初始化命令
 */
export function cwdHook(shellPath) {
    const base = pathBasename(shellPath).toLowerCase()
    if (base === 'bash') {
        return 'PROMPT_COMMAND=\'printf "\\033]7;file://%s%s\\007" "$(hostname)" "$PWD"\'\r'
    }
    if (base === 'zsh') {
        return 'precmd() { printf "\\033]7;file://%s%s\\007" "$(hostname)" "$PWD"; }\r'
    }
    if (base === 'powershell.exe' || base === 'pwsh.exe' || base === 'pwsh') {
        // 直接写 char 27/7，避开 PS 5.1 的 `e 转义在 ConPTY 下丢失 ESC 的问题
        return '$__p=$function:prompt;function prompt{$e=[char]27;$u=([uri](Get-Location).Path).AbsoluteUri;[Console]::Write("$e]7;$u$([char]7)");&$__p}\r'
    }
    return ''
}

function pathBasename(p) {
    return String(p).split(/[\\/]/).pop() || ''
}

/** 判断路径是否为存在的目录 */
async function isDir(dir) {
    if (!dir) return false
    try {
        return (await fs.stat(dir)).isDirectory()
    } catch {
        return false
    }
}

/**
 * 计算终端初始工作目录：优先持久化 cwd，其次第一个授权工作目录，最后用户主目录。
 */
async function initialCwd() {
    const saved = (await getTerminalState()).cwd
    const ws = await getWorkspace()
    const candidates = [saved, ...ws.roots.map((r) => r.path), os.homedir()]
    for (const dir of candidates) {
        if (await isDir(dir)) return dir
    }
    return process.cwd()
}

/**
 * 启动一个 PTY 会话。
 * @param {{cols?: number, rows?: number, cwd?: string}} options 初始尺寸与目录
 * @returns {Promise<{proc: Object, cwd: string, hook: string}>} PTY 实例、初始目录与 OSC 7 hook
 */
export async function spawnTerminal({cols = 80, rows = 24, cwd} = {}) {
    const {shell, args, fallback} = shellLaunch()
    const startDir = (await isDir(cwd)) ? cwd : await initialCwd()
    const env = {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor'
    }
    // 避免继承宿主环境的 PROMPT_COMMAND 与注入的 hook 冲突
    delete env.PROMPT_COMMAND

    const options = {
        name: 'xterm-256color',
        cols: Math.max(20, Math.min(400, Number(cols) || 80)),
        rows: Math.max(5, Math.min(200, Number(rows) || 24)),
        cwd: startDir,
        env
    }

    let proc
    try {
        proc = pty.spawn(shell, args, options)
    } catch (e) {
        if (shell === fallback) throw e
        proc = pty.spawn(fallback, [], options)
    }

    return {proc, cwd: startDir, hook: cwdHook(shell)}
}
