import React, { useEffect, useMemo, useRef, useState } from "react";
import { filterCommands, SHORTCUTS } from "./commands";

export default function CommandPalette({
  commands,
  open,
  initialMode = "commands",
  onClose,
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState(initialMode);
  const inputRef = useRef(null);
  const list = useMemo(
    () => filterCommands(commands, query),
    [commands, query],
  );

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setQuery("");
    setSelected(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, initialMode]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  if (!open) return null;

  const run = (cmd) => {
    onClose();
    cmd?.run?.();
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        {mode === "help" ? (
          <>
            <div className="palette-header">
              <span>快捷键一览</span>
              <button onClick={onClose}>×</button>
            </div>
            <div className="palette-help">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="palette-help-row">
                  <span>{s.desc}</span>
                  <kbd>{s.keys}</kbd>
                </div>
              ))}
            </div>
            <div className="palette-footer">按 Esc 或点击空白处关闭</div>
          </>
        ) : (
          <>
            <div className="palette-input-row">
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onClose();
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelected((i) => Math.min(list.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelected((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    run(list[selected]);
                  }
                }}
                placeholder="输入命令名称或快捷键…"
              />
              <button onClick={() => setMode("help")} title="查看快捷键帮助">
                ?
              </button>
            </div>
            <div className="palette-list">
              {list.map((c, i) => (
                <div
                  key={c.id}
                  className={"palette-item" + (i === selected ? " active" : "")}
                  onMouseEnter={() => setSelected(i)}
                  onClick={() => run(c)}
                >
                  <span className="palette-item-title">{c.title}</span>
                  <span className="palette-item-category">{c.category}</span>
                  {c.keys && <kbd>{c.keys}</kbd>}
                </div>
              ))}
              {list.length === 0 && (
                <div className="palette-empty">无匹配命令</div>
              )}
            </div>
            <div className="palette-footer">
              ↑↓ 选择 · Enter 执行 · Esc 关闭 · ? 查看快捷键
            </div>
          </>
        )}
      </div>
    </div>
  );
}
