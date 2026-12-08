// 搜索浮层（Ctrl+K）：全库搜索书名、划线、笔记、问答、抽取、概念、议题；点击结果定位
import { useEffect, useRef, useState } from 'react'
import { searchAll, type SearchHit, type SearchKind } from '../store/db'

export const KIND_LABEL: Record<SearchKind, string> = { source: '书', annotation: '划线 / 笔记', qa: '问答', extraction: '摘要 / 翻译 / 概念', concept: '概念', topic: '议题' }

interface Props {
  open: boolean
  onClose: () => void
  onPick: (h: SearchHit) => void
}

export default function SearchOverlay({ open, onClose, onPick }: Props) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setQ(''); setHits([]); setActive(0); setTimeout(() => inputRef.current?.focus(), 30) } }, [open])
  useEffect(() => { if (!q.trim()) { setHits([]); return } let alive = true; const t = setTimeout(async () => { const r = await searchAll(q); if (alive) { setHits(r); setActive(0) } }, 120); return () => { alive = false; clearTimeout(t) } }, [q])
  if (!open) return null
  return (
    <div className="searchMask" onClick={onClose}>
      <div className="searchBox" id="searchBox" onClick={e => e.stopPropagation()}>
        <input ref={inputRef} id="searchInput" value={q} placeholder="搜索书名、划线、笔记、问答、概念、议题…" onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(hits.length - 1, a + 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
            if (e.key === 'Enter' && hits[active]) onPick(hits[active])
          }} />
        <div className="searchResults" id="searchResults">
          {q.trim() && hits.length === 0 && <div className="muted">没有找到「{q}」相关的内容</div>}
          {hits.map((h, i) => (
            <div key={h.kind + h.id} className={'searchHit ' + (i === active ? 'on' : '')} data-hit={h.kind} onMouseEnter={() => setActive(i)} onClick={() => onPick(h)}>
              <span className="badge kind">{KIND_LABEL[h.kind]}</span>
              <div className="shMain"><div className="shTitle">{h.title || h.snippet}</div>{h.title && h.snippet && <div className="shSnippet">{h.snippet}</div>}</div>
              {h.source_title && <span className="shSrc">《{h.source_title}》</span>}
            </div>
          ))}
        </div>
        <div className="searchFoot muted">↑↓ 选择 · 回车打开 · Esc 关闭</div>
      </div>
    </div>
  )
}
