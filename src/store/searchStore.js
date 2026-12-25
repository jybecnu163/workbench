import { create } from 'zustand'

/**
 * 最近一次跨文件搜索结果与命中摘要，供 `@search` 引用。
 * 只保留有限条命中，避免撑爆 AI 上下文。
 */
export const MAX_REFERENCE_HITS = 30

export function collectSearchHits(results, limit = MAX_REFERENCE_HITS) {
  const hits = []
  for (const file of results?.files || []) {
    for (const m of file.matches || []) {
      if (hits.length >= limit) return hits
      hits.push({
        path: file.path,
        rootId: file.rootId,
        line: m.line,
        text: m.text,
      })
    }
  }
  return hits
}

export const useSearchStore = create(set => ({
  lastQuery: '',
  hits: [],
  totalMatches: 0,
  truncated: false,
  setLastSearch(results) {
    set({
      lastQuery: results?.query || '',
      hits: collectSearchHits(results),
      totalMatches: results?.totalMatches || 0,
      truncated: !!results?.truncated,
    })
  },
  clearLastSearch() {
    set({ lastQuery: '', hits: [], totalMatches: 0, truncated: false })
  },
}))
