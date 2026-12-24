/**
 * 系统终端打开服务。
 * 使用 spawn 传参而非 shell 字符串拼接，避免路径中的特殊字符引发命令注入。
 */
import { spawn } from 'child_process'
import { resolveFilePath } from './fs/files.js'

/**
 * 根据当前平台构造候选终端启动命令（按优先级排列）。
 * @param {string} full 要打开的目录绝对路径
 * @returns {Array<{cmd:string, args:string[]}>} 候选命令列表
 */
function buildCandidates(full) {
    if (process.platform === 'win32') {
        return [
            // Windows Terminal 可直接指定工作目录
            { cmd: 'wt.exe', args: ['-d', full] },
            // 回退到 cmd：start 的 /D 用于设置新窗口起始目录
            { cmd: 'cmd.exe', args: ['/c', 'start', '', '/d', full, 'cmd.exe'] },
        ]
    }
    if (process.platform === 'darwin') {
        return [{ cmd: 'open', args: ['-a', 'Terminal', full] }]
    }
    return [
        { cmd: 'gnome-terminal', args: ['--working-directory=' + full] },
        { cmd: 'xfce4-terminal', args: ['--working-directory=' + full] },
        { cmd: 'konsole', args: ['--workdir', full] },
        // xterm 通过 bash -c 切换目录，路径作为 $1 传参，不参与命令解析
        { cmd: 'xterm', args: ['-e', 'bash', '-c', 'cd -- "$1" && exec bash', '_', full] },
    ]
}

/**
 * 在操作系统终端中打开指定工作目录下的某个目录。
 * 启动后即解除引用，不等待终端窗口关闭。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 */
export async function openTerminal(rootId, relPath = '') {
    const full = await resolveFilePath(rootId, relPath)
    const errors = []

    for (const { cmd, args } of buildCandidates(full)) {
        try {
            const child = spawn(cmd, args, {
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
            })
            await new Promise((resolve, reject) => {
                child.once('spawn', resolve)
                child.once('error', reject)
            })
            child.unref()
            return true
        } catch (e) {
            // 命令不存在时继续尝试下一个候选终端
            errors.push(e.message)
        }
    }
    throw new Error('No supported terminal found: ' + errors.join('; '))
}
