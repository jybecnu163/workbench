/**
 * 文件服务聚合出口。
 * 保持原有导入路径不变，实际实现拆分到 fs/files.js 与 fs/browse.js。
 */
export {
    FileConflictError,
    listDir,
    listIndex,
    readFile,
    readFileSlice,
    resolveFilePath,
    writeFile,
    deleteFile,
    createDir,
    renamePath,
    deletePath,
} from './fs/files.js'
export { browseDir } from './fs/browse.js'
