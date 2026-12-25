import React, { useState } from 'react'

function ProposalCard({ proposal, onApprove, onDiscard }) {
  const hunks = proposal.hunks || []
  const [selected, setSelected] = useState(() => new Set(hunks.map(h => h.id)))
  const allSelected = hunks.length > 0 && selected.size === hunks.length
  const toggle = id =>
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(hunks.map(h => h.id)))
  const canApply = hunks.length === 0 || selected.size > 0

  return (
    <div className="ai-proposal">
      <div className="ai-proposal-title">⚠ 需要确认：{proposal.reason || proposal.name}</div>
      <div className="ai-proposal-path">{proposal.summary || proposal.rootId + ':' + proposal.relPath}</div>
      {hunks.length > 0 ? (
        <>
          <div className="ai-proposal-toolbar">
            <label>
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
              全选（{selected.size}/{hunks.length} 块）
            </label>
          </div>
          <div className="ai-proposal-hunks">
            {hunks.map(h => {
              const added = h.lines.filter(l => l.type === 'add').length
              const removed = h.lines.filter(l => l.type === 'del').length
              return (
                <div key={h.id} className="ai-proposal-hunk">
                  <label className="ai-hunk-header">
                    <input type="checkbox" checked={selected.has(h.id)} onChange={() => toggle(h.id)} />
                    <span>第 {h.oldStart} 行</span>
                    <span className="diff-add">+{added}</span>
                    <span className="diff-del">-{removed}</span>
                  </label>
                  <pre className="ai-proposal-diff">
                    {h.lines.map((l, i) => (
                      <div key={i} className={'diff-line diff-' + l.type}>
                        {l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  '}
                        {l.text}
                      </div>
                    ))}
                  </pre>
                </div>
              )
            })}
          </div>
        </>
      ) : proposal.diff ? (
        <pre className="ai-proposal-diff">{proposal.diff}</pre>
      ) : null}
      <div className="ai-proposal-actions">
        <button
          className="primary"
          disabled={!canApply}
          onClick={() => onApprove(proposal.id, hunks.length ? [...selected] : undefined)}
        >
          {proposal.name === 'run_command' ? '确认执行' : '应用所选' + (hunks.length ? `（${selected.size} 块）` : '')}
        </button>
        <button onClick={() => onDiscard(proposal.id)}>全部放弃</button>
      </div>
    </div>
  )
}

export default function ProposalDialog({ proposals, onApprove, onDiscard }) {
  if (!proposals.length) return null
  return (
    <div className="ai-proposals">
      {proposals.map(p => (
        <ProposalCard key={p.id} proposal={p} onApprove={onApprove} onDiscard={onDiscard} />
      ))}
    </div>
  )
}
