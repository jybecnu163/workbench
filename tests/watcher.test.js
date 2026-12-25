import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { isGitMetaPath, isIgnoredGitPath } from '../server/watcher.js'

describe('Git 元数据监听路径过滤', () => {
  const gitDir = path.join('repo', '.git')

  it('只把索引与引用相关文件视为 Git 元数据变化', () => {
    for (const name of ['index', 'HEAD', 'packed-refs', 'MERGE_HEAD', 'refs/heads/main']) {
      assert.equal(isGitMetaPath(gitDir, path.join(gitDir, name)), true, name)
    }
    for (const name of ['config', 'objects/ab/cdef', 'logs/HEAD', 'hooks/pre-commit']) {
      assert.equal(isGitMetaPath(gitDir, path.join(gitDir, name)), false, name)
    }
  })

  it('ignored 放行根目录与 refs 目录以保证 chokidar 递归', () => {
    assert.equal(isIgnoredGitPath(gitDir, gitDir), false)
    assert.equal(isIgnoredGitPath(gitDir, path.join(gitDir, 'refs')), false)
    assert.equal(isIgnoredGitPath(gitDir, path.join(gitDir, 'refs', 'heads')), false)
    assert.equal(isIgnoredGitPath(gitDir, path.join(gitDir, 'index')), false)
    assert.equal(isIgnoredGitPath(gitDir, path.join(gitDir, 'objects')), true)
  })
})
