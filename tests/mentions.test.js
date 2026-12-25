import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  matchMention,
  matchPathQuery,
  collectFileCandidates,
  collectDirCandidates,
  collectRootCandidates,
  collectGitCandidates,
  collectSearchCandidates,
  collectRunCandidates,
  extractRunCommand,
  buildMentionCandidates,
  removeToken,
} from '../src/components/mentions.js'

describe('@ 文件引用补全', () => {
  const sources = {
    editorTabs: [
      { key: 'root1:src/App.jsx', rootId: 'root1', path: 'src/App.jsx', name: 'App.jsx' },
      { key: 'root1:README.md', rootId: 'root1', path: 'README.md', name: 'README.md' },
      { key: 'root1:logo.png', rootId: 'root1', path: 'logo.png', name: 'logo.png', isImage: true },
    ],
    treeCache: {
      'root1:src': [
        { name: 'App.jsx', type: 'file' },
        { name: 'main.jsx', type: 'file' },
        { name: 'components', type: 'dir' },
      ],
      'root2:': [{ name: 'package.json', type: 'file' }],
    },
  }

  it('matchMention 前缀匹配优先于子串匹配', () => {
    assert.equal(matchMention('App', 'App.jsx'), 1)
    assert.ok(matchMention('pp', 'App.jsx') >= 2)
    assert.equal(matchMention('zzz', 'App.jsx'), -1)
  })

  it('从已打开 tabs 与 treeCache 收集候选并去重、排除图片与目录', () => {
    const cands = collectFileCandidates('', sources)
    const names = cands.map(c => c.title)
    assert.ok(names.includes('App.jsx'))
    assert.ok(names.includes('main.jsx'))
    assert.ok(names.includes('package.json'))
    assert.ok(!names.includes('logo.png'))
    assert.ok(!names.includes('components'))
    assert.equal(cands.filter(c => c.title === 'App.jsx').length, 1)
  })

  it('候选项带统一的 token 与 chip 结构', () => {
    const cands = buildMentionCandidates('App', sources)
    assert.equal(cands.length, 1)
    assert.equal(cands[0].type, 'file')
    assert.equal(cands[0].token, '@App.jsx')
    assert.equal(cands[0].chip.key, 'root1:src/App.jsx')
    assert.equal(cands[0].chip.rootId, 'root1')
    assert.equal(cands[0].chip.path, 'src/App.jsx')
  })

  it('按文件名片段过滤候选', () => {
    const cands = collectFileCandidates('pkg', sources)
    assert.equal(cands.length, 0)
    assert.equal(collectFileCandidates('package', sources)[0].title, 'package.json')
  })

  it('collectDirCandidates 从 treeCache 与 roots 收集目录候选', () => {
    const ds = collectDirCandidates('src', { roots: [{ id: 'root1', name: 'proj' }], treeCache: sources.treeCache })
    assert.ok(ds.some(c => c.type === 'dir' && c.title === 'src/'))
    assert.equal(ds.find(c => c.title === 'src/').chip.path, 'src')
    assert.equal(ds.find(c => c.title === 'src/').chip.type, 'dir')
  })

  it('buildMentionCandidates 合并文件与目录候选', () => {
    const all = buildMentionCandidates('App', {
      editorTabs: sources.editorTabs,
      treeCache: sources.treeCache,
      roots: [{ id: 'root1', name: 'proj' }],
    })
    assert.ok(all.some(c => c.type === 'file' && c.title === 'App.jsx'))
  })

  it('collectRootCandidates 从 roots 收集工作区候选并支持 root: 前缀', () => {
    const roots = [{ id: 'r1', name: 'frontend', path: '/p/frontend' }]
    assert.equal(collectRootCandidates('front', { roots })[0].chip.rootId, 'r1')
    assert.equal(collectRootCandidates('root:front', { roots })[0].token, '@root:frontend')
  })

  it('collectGitCandidates 生成摘要与单文件 diff 候选', () => {
    const roots = [{ id: 'r1', name: 'frontend' }]
    const summary = collectGitCandidates('git', { roots })
    assert.equal(summary[0].chip.scope, 'summary')
    const fileScope = collectGitCandidates('git:App', {
      roots,
      editorTabs: sources.editorTabs,
    })
    assert.ok(fileScope.some(c => c.chip.scope === 'file' && c.chip.git.path === 'src/App.jsx'))
  })

  it('collectSearchCandidates 从最近搜索生成候选，无搜索时返回空', () => {
    assert.equal(collectSearchCandidates('search', { searchState: { lastQuery: '' } }).length, 0)
    const c = collectSearchCandidates('sea', {
      searchState: { lastQuery: 'TODO', hits: [{ path: 'a.js', line: 1, text: 'TODO' }] },
    })
    assert.equal(c.length, 1)
    assert.equal(c[0].token, '@search')
    assert.equal(c[0].chip.lastQuery, 'TODO')
  })

  it('collectRunCandidates 与 extractRunCommand 解析 @run 命令', () => {
    assert.equal(collectRunCandidates('run')[0].token, '@run')
    const roots = [
      { id: 'r1', name: 'a', readOnly: true },
      { id: 'r2', name: 'b' },
    ]
    assert.deepEqual(extractRunCommand('@run npm test', { roots }), { rootId: 'r2', command: 'npm test' })
    assert.equal(extractRunCommand('普通消息', { roots }), null)
  })

  it('matchPathQuery 按目录前缀与相对路径匹配', () => {
    assert.ok(matchPathQuery('src/comp', 'src/components/Button.jsx') >= 0)
    assert.equal(matchPathQuery('src/comp', 'src/App.jsx'), -1)
    assert.equal(matchPathQuery('src/', 'src/App.jsx'), 0)
    assert.equal(matchPathQuery('App', 'src/App.jsx'), -1)
  })

  it('扁平索引让 @file 与 @dir 触达任意层级目录与文件', () => {
    const index = {
      root1: {
        files: ['src/App.jsx', 'src/components/ui/Button.jsx', 'docs/guide.md'],
        dirs: ['src', 'src/components', 'src/components/ui', 'docs'],
      },
    }
    const deep = collectFileCandidates('src/comp/Button', { mentionIndex: index })
    assert.equal(deep.length, 1)
    assert.equal(deep[0].chip.path, 'src/components/ui/Button.jsx')
    assert.equal(deep[0].token, '@src/components/ui/Button.jsx')

    const inDir = collectFileCandidates('docs/', { mentionIndex: index })
    assert.equal(inDir.length, 1)
    assert.equal(inDir[0].chip.path, 'docs/guide.md')

    const dirs = collectDirCandidates('src/components/', { mentionIndex: index })
    assert.ok(dirs.some(d => d.chip.path === 'src/components/ui'))
  })

  it('removeToken 删除 chip 对应的 token 并清理多余空格', () => {
    assert.equal(removeToken('请修复 @App.jsx 的问题', '@App.jsx'), '请修复 的问题')
    assert.equal(removeToken('@App.jsx', '@App.jsx'), '')
    assert.equal(removeToken('hello', '@App.jsx'), 'hello')
  })
})
