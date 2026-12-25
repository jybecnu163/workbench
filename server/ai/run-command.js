/**
 * 受控 shell 命令执行（`@run` 与 AI 工具共用）。
 * 不经过 shell 字符串拼接：命令与参数一律以 execFile 数组传入；
 * cwd 限定已授权且非只读的根目录；白名单 + 危险命令拦截 + 输出截断。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)
const RUN_TIMEOUT_MS = 10000
const RUN_OUTPUT_LIMIT = 8000

/** 允许的基础命令（白名单，匹配 argv[0] 的可执行文件名） */
const ALLOWED_COMMANDS = new Set([
    'node',
    'npm',
    'npx',
    'git',
    'python',
    'python3',
    'pytest',
    'ls',
    'cat',
    'echo',
    'pwd',
    'grep',
    'find',
    'dir',
    'type',
    'where',
    'whoami',
    'date',
    'cut',
    'head',
    'tail',
    'sort',
    'wc',
])

/** 危险子命令/参数片段（大小写不敏感） */
const DENIED_TOKENS = [
    'rm',
    'del',
    'rd',
    'rmdir',
    'format',
    'mkfs',
    'shutdown',
    'reboot',
    'sudo',
    'su',
    'chmod',
    'chown',
    'curl',
    'wget',
    'invoke-webrequest',
    'ssh',
    'scp',
    'nc',
    'netcat',
    'taskkill',
    'stop-process',
    'reg',
    'diskpart',
    'bcdedit',
    'eval',
    'exec',
]

/** Shell 元字符与重定向，命中即拒绝（避免任何命令注入面） */
const SHELL_META = /[|&;<>`$(){}[\]!*?~\\"]/

/**
 * 将用户输入的命令字符串安全拆分为 argv。
 * 不支持引号内的复杂转义；命中 shell 元字符直接拒绝。
 * @param {string} command
 * @returns {string[]} argv
 */
export function parseCommand(command) {
    const raw = String(command || '').trim()
    if (!raw) throw new Error('命令不能为空')
    if (SHELL_META.test(raw)) throw new Error('命令包含不允许的 shell 元字符或重定向')
    const argv = raw.split(/\s+/).filter(Boolean)
    if (argv.length > 20) throw new Error('命令参数过多')
    return argv
}

/** 校验命令是否允许执行，返回 argv；不合法时抛错 */
export function validateCommand(command, root) {
    if (!root) throw new Error('未授权的工作目录')
    if (root.readOnly) throw new Error('该工作目录为只读，禁止执行命令')
    const argv = parseCommand(command)
    const exe = argv[0].split(/[\\/]/).pop().toLowerCase()
    if (!ALLOWED_COMMANDS.has(exe)) throw new Error('命令不在允许列表中：' + argv[0])
    const lower = argv.map(a => a.toLowerCase())
    for (const token of lower) {
        if (DENIED_TOKENS.includes(token)) throw new Error('包含被禁止的命令或参数：' + token)
        if (token.startsWith('--eval') || token.startsWith('-e=')) throw new Error('禁止脚本内联执行参数')
    }
    // npm / npx 仅允许只读或测试类子命令，避免 npm install/postinstall 执行任意脚本
    if (exe === 'npm' || exe === 'npx') {
        const sub = (lower[1] || '').replace(/^--/, '')
        const allowedSub = new Set([
            'test',
            'run',
            'lint',
            'exec',
            'list',
            'ls',
            'view',
            'audit',
            'outdated',
            'help',
            'version',
            '-v',
            '--version',
        ])
        if (!allowedSub.has(sub)) throw new Error('npm/npx 仅允许只读或测试类子命令：' + sub)
        if (exe === 'npx' && sub === 'exec') throw new Error('禁止 npx exec')
        // npm run 仅允许预定义的安全脚本，避免执行任意 scripts 条目
        if (sub === 'run' || sub === 'run-script') {
            const script = lower[2] || ''
            const allowedScript = new Set(['test', 'lint', 'build', 'typecheck', 'format:check', 'format'])
            if (!allowedScript.has(script)) throw new Error('包含被禁止的命令或参数：' + script)
        }
    }
    return argv
}

/**
 * 在授权根目录内执行一条受控命令。
 * @param {{id: string, path: string, readOnly?: boolean}} root 已授权工作目录
 * @param {string} command 命令字符串
 * @returns {Promise<{ok: boolean, command: string, cwd: string, output: string, code: number}>}
 */
export async function runCommand(root, command) {
    const argv = validateCommand(command, root)
    const [exe, ...args] = argv
    try {
        const { stdout = '', stderr = '' } = await execFileAsync(exe, args, {
            cwd: root.path,
            timeout: RUN_TIMEOUT_MS,
            maxBuffer: 2 * 1024 * 1024,
            env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
        })
        let output = (stdout + (stderr ? '\n[stderr]\n' + stderr : '')).trim()
        if (output.length > RUN_OUTPUT_LIMIT) {
            output = output.slice(0, RUN_OUTPUT_LIMIT) + '\n…（输出已截断）'
        }
        return { ok: true, command, cwd: root.path, output: output || '(无输出)', code: 0 }
    } catch (e) {
        const out = String(e.stdout || '') + String(e.stderr || e.message || '')
        let output = out.trim()
        if (output.length > RUN_OUTPUT_LIMIT) output = output.slice(0, RUN_OUTPUT_LIMIT) + '\n…（输出已截断）'
        return {
            ok: false,
            command,
            cwd: root.path,
            output: output || e.message || '命令执行失败',
            code: typeof e.code === 'number' ? e.code : 1,
        }
    }
}
