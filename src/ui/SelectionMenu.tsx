import { useEffect, useState } from 'react'
import type { SelectionInfo } from '../types'

type Action = 'ask' | 'summary' | 'translate' | 'graph' | 'highlight' | 'underline' | 'note' | 'favorite' | 'topic'

interface Props {
  sel: SelectionInfo | null
  onAction: (action: Action, sel: SelectionInfo) => void
  onClose: () => void
}

const ACTIONS: Array<{ id: Action; label: string; cls?: string }> = [
  { id: 'ask', label: '提问' }, { id: 'summary', label: '摘要' }, { id: 'translate', label: '翻译' }, { id: 'graph', label: '概念' },
  { id: 'highlight', label: '高亮', cls: 'mark' }, { id: 'underline', label: '下划线', cls: 'mark' }, { id: 'note', label: '笔记', cls: 'mark' },
  { id: 'favorite', label: '★ 收藏', cls: 'fav' }, { id: 'topic', label: '加入议题', cls: 'fav' },
]

export default function SelectionMenu({ sel, onAction, onClose }: Props) {
  const [x, setX] = useState(0), [y, setY] = useState(0)
  useEffect(() => {
    if (!sel) return
    const w = 600
    setX(Math.max(8, Math.min(sel.menuX - 200, window.innerWidth - w - 12)))
    setY(Math.min(sel.menuY, window.innerHeight - 56))
  }, [sel])
  if (!sel) return null
  return (
    <div className="selmenu" style={{ left: x, top: y }} onPointerDown={e => e.stopPropagation()}>
      {ACTIONS.map(a => (
        <button key={a.id} data-act={a.id} className={a.cls ?? ''} onClick={() => { onAction(a.id, sel); onClose() }}>{a.label}</button>
      ))}
      <span className="seltext" title={sel.text}>{sel.text.slice(0, 24)}{sel.text.length > 24 ? '…' : ''}</span>
    </div>
  )
}
