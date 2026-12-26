import React, { useEffect, useMemo, useState } from 'react'
import { getAuthToken } from '../api.js'
import { useThemeStore } from '../store/themeStore'
import { buildPreviewDoc, previewKind } from '../editor/preview.js'

/** 构建相对图片资源的授权接口前缀（带 token 供沙箱 iframe 加载） */
function buildAssetBase(tab) {
  const dir = tab.path.includes('/') ? tab.path.slice(0, tab.path.lastIndexOf('/') + 1) : ''
  return (
    '/api/fs/image?rootId=' +
    encodeURIComponent(tab.rootId) +
    '&token=' +
    encodeURIComponent(getAuthToken()) +
    '&path=' +
    encodeURIComponent(dir)
  )
}

/** 沙箱分屏预览：iframe 禁用脚本与同源访问，内容随编辑实时同步 */
export default function PreviewPane({ tab }) {
  const theme = useThemeStore(s => s.theme)
  const kind = previewKind(tab.name || tab.path)
  const [doc, setDoc] = useState('')
  const assetBase = useMemo(() => buildAssetBase(tab), [tab.rootId, tab.path])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDoc(buildPreviewDoc({ kind, content: tab.content, theme, assetBase }))
    }, 120)
    return () => clearTimeout(timer)
  }, [kind, tab.content, theme, assetBase])

  return (
    <div className="preview-pane">
      <div className="preview-header">
        <span>预览</span>
        <span className="preview-hint">沙箱模式 · 实时同步</span>
      </div>
      <iframe key={tab.key} className="preview-frame" title={tab.name + ' 预览'} sandbox="" srcDoc={doc} />
    </div>
  )
}
