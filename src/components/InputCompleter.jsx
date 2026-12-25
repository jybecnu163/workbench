import React from 'react'

/**
 * 通用输入框补全弹层，供 `/` 斜杠命令与 `@` 引用补全共用。
 * 候选项：{ id, title, desc, icon? }
 */
export default function InputCompleter({ items = [], active = 0, onSelect, onHover, emptyHint, onMouseDown }) {
  if (!items.length && !emptyHint) return null
  return (
    <div className="input-completer" onMouseDown={onMouseDown}>
      {items.length ? (
        items.map((item, i) => (
          <div
            key={item.id}
            className={'input-completer-item' + (i === active ? ' active' : '')}
            onMouseEnter={() => onHover && onHover(i)}
            onClick={() => onSelect && onSelect(item, i)}
          >
            {item.icon && <span className="input-completer-icon">{item.icon}</span>}
            <span className="input-completer-title">{item.title}</span>
            {item.desc && <span className="input-completer-desc">{item.desc}</span>}
          </div>
        ))
      ) : (
        <div className="input-completer-empty">{emptyHint}</div>
      )}
    </div>
  )
}
