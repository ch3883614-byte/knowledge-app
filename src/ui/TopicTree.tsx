// "按议题整体"：AI 自动归类后的层级议题树 + 条目（带来源），可展开、定位、移动、重命名、删除
import { useMemo, useState } from 'react'
import type { ClassifiedItem, Topic } from '../store/db'

interface Props {
  topics: Topic[]
  items: ClassifiedItem[]
  status: string
  onLocate: (item: ClassifiedItem) => void
  onMove: (item: ClassifiedItem, topicId: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
}

interface Node { topic: Topic; children: Node[]; own: ClassifiedItem[]; total: number }

export default function TopicTree({ topics, items, status, onLocate, onMove, onRename, onDelete }: Props) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const tree = useMemo(() => {
    const byId = new Map<string, Node>()
    topics.forEach(t => byId.set(t.id, { topic: t, children: [], own: [], total: 0 }))
    const roots: Node[] = []
    byId.forEach(n => { const p = n.topic.parent_id ? byId.get(n.topic.parent_id) : null; if (p) p.children.push(n); else roots.push(n) })
    items.forEach(it => { const n = it.topic_id ? byId.get(it.topic_id) : null; if (n) n.own.push(it) })
    const mark = (n: Node): number => { n.total = n.own.length + n.children.reduce((s, c) => s + mark(c), 0); return n.total }
    roots.forEach(mark)
    const sortRec = (n: Node) => { n.children.sort((a, b) => b.total - a.total); n.children.forEach(sortRec) }
    roots.sort((a, b) => b.total - a.total); roots.forEach(sortRec)
    return { roots, loose: items.filter(i => !i.topic_id) }
  }, [topics, items])

  const render = (n: Node, depth: number) => {
    const isOpen = open[n.topic.id] ?? true // 默认全部展开，避免只看到计数看不到条目
    return (
      <div className="tnode" key={n.topic.id} data-topic-node={n.topic.id}>
        <div className="trow" style={{ paddingLeft: 8 + depth * 16 }}>
          <button className="tw" onClick={() => setOpen(o => ({ ...o, [n.topic.id]: !isOpen }))}>{n.children.length ? (isOpen ? '▾' : '▸') : '·'}</button>
          {editing === n.topic.id ? (
            <input autoFocus className="tedit" defaultValue={n.topic.name} onBlur={e => { onRename(n.topic.id, e.target.value.trim() || n.topic.name); setEditing(null) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
          ) : (
            <span className="tname" onDoubleClick={() => setEditing(n.topic.id)} title="双击重命名">{n.topic.name}</span>
          )}
          <small>{n.total}</small>
          <span className="tops">
            <button className="tiny" onClick={() => setEditing(n.topic.id)}>改名</button>
            <button className="tiny danger" onClick={() => { if (confirm(`删除议题「${n.topic.name}」？其中的条目会变成未归类，稍后由 AI 重新归类。`)) onDelete(n.topic.id) }}>删除</button>
          </span>
        </div>
        {isOpen && <>
          {n.own.map(it => <ItemRow key={it.id} it={it} depth={depth + 1} topics={topics} onLocate={onLocate} onMove={onMove} />)}
          {n.children.map(c => render(c, depth + 1))}
        </>}
      </div>
    )
  }

  return (
    <div className="topicTree" id="topicTree">
      <div className="hint">你的划线、下划线、批注和笔记会由 AI 自动归入议题（可按作者 / 流派 / 阶段 / 观点逐级细分）。双击议题名可改名。{status && <span className="cstatus" id="classStatus">{status}</span>}</div>
      {tree.roots.length === 0 && <div className="muted">还没有归类结果。先在正文里做一些划线或笔记，AI 会自动整理。</div>}
      {tree.roots.map(n => render(n, 0))}
      {tree.loose.length > 0 && <div className="muted" style={{ marginTop: 8 }}>还有 {tree.loose.length} 条等待归类…</div>}
    </div>
  )
}

function ItemRow({ it, depth, topics, onLocate, onMove }: { it: ClassifiedItem; depth: number; topics: Topic[]; onLocate: (i: ClassifiedItem) => void; onMove: (i: ClassifiedItem, t: string) => void }) {
  return (
    <div className="tirow" data-topic-item={it.id} style={{ paddingLeft: 28 + depth * 16 }}>
      <div className="annoHead"><span className={'badge ' + (it.kind === 'favorite' ? 'fav' : '')}>{it.label}</span><span className="srcTitle">{it.source_title ? `《${it.source_title}》` : ''}</span><span className="when">{(it.created_at || '').slice(0, 10)}</span></div>
      <div className="excerpt" onClick={() => onLocate(it)} title="点击定位到原文">{it.text}</div>
      {it.note && <div className="tnote">我的笔记：{it.note}</div>}
      <div className="annoOps">
        <button className="tiny" onClick={() => onLocate(it)}>定位</button>
        <select className="tiny tmove" value={it.topic_id ?? ''} onChange={e => onMove(it, e.target.value)} title="移动到其他议题">
          {topics.map(t => <option key={t.id} value={t.id}>{t.path}</option>)}
        </select>
      </div>
    </div>
  )
}
