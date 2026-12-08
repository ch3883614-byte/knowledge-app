// 议题页：某个议题（含子议题）下的全部划线 / 批注 / 收藏，统一查看；可跨条目提问；可改名 / 删除
import { useEffect, useRef, useState } from 'react'
import { streamChat, detectMode, DEFAULT_MODEL } from '../ai/client'
import { topicAskPrompt } from '../ai/prompts'
import { saveQA, logOp, type Topic, type ClassifiedItem } from '../store/db'
import renderMd from './renderMd'

interface Props {
  topic: Topic
  items: ClassifiedItem[]
  onRename: (name: string) => void
  onDelete: () => void
  onLocate: (item: ClassifiedItem) => void
}

interface TRun { q: string; text: string; done: boolean; error?: string }

export default function TopicPage({ topic, items, onRename, onDelete, onLocate }: Props) {
  const [name, setName] = useState(topic.name)
  const [q, setQ] = useState(''), [runs, setRuns] = useState<TRun[]>([]), [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => { setName(topic.name); setRuns([]) }, [topic.id])
  useEffect(() => { bodyRef.current?.scrollTo(0, bodyRef.current.scrollHeight) }, [runs])

  const annotations = items.filter(i => i.kind === 'annotation'), favorites = items.filter(i => i.kind === 'favorite')
  const sources = [...new Set(items.map(i => i.source_title).filter(Boolean))]

  const ask = async () => {
    const question = q.trim(); if (!question || busy) return
    setQ(''); const id = runs.length
    setRuns(r => [...r, { q: question, text: '', done: false }]); setBusy(true)
    const mode = detectMode(); const t0 = performance.now()
    try {
      if (!items.length) throw new Error('这个议题下还没有内容。')
      const blocks = items.map(i => ({ kind: i.label, source: i.source_title || '材料', text: i.text + (i.note ? `（我的笔记：${i.note}）` : '') }))
      const full = await streamChat(topicAskPrompt(question, blocks), { mode, apiKey: localStorage.getItem('ks.ai.key') ?? '', model: DEFAULT_MODEL, onDelta: d => setRuns(r => r.map((x, i) => i === id ? { ...x, text: x.text + d } : x)) })
      await saveQA(null, question, full, DEFAULT_MODEL, mode); await logOp('topic-ask', DEFAULT_MODEL, mode, Math.round(performance.now() - t0))
      setRuns(r => r.map((x, i) => i === id ? { ...x, done: true } : x))
    } catch (e: any) { setRuns(r => r.map((x, i) => i === id ? { ...x, error: e.message, done: true } : x)) }
    finally { setBusy(false) }
  }

  return (
    <div className="topicPage" id="topicPage">
      <div className="topicBody" ref={bodyRef}>
        <div className="topicHead">
          <div className="crumbPath">{topic.path.split(' / ').map((p, i) => <span key={i}>{i > 0 && <span className="sep">›</span>}{p}</span>)}</div>
          <input id="topicName" className="tname" value={name} onChange={e => setName(e.target.value)} placeholder="议题名称" />
          <div className="tops">
            <button className="primary" id="topicSave" onClick={() => onRename(name.trim() || topic.name)}>保存名称</button>
            <button className="tiny danger" id="topicDelete" onClick={() => { if (confirm('删除这个议题（含子议题）？其中的条目会变成未归类，稍后由 AI 重新归类。')) onDelete() }}>删除议题</button>
          </div>
          <div className="muted">{items.length} 条 · 来自 {sources.length} 份材料{sources.length ? '：' + sources.map(s => `《${s}》`).join('、') : ''}</div>
        </div>

        <section className="tsec">
          <h4>就这个议题提问</h4>
          <div className="muted">基于下面的划线、批注与收藏作答，每条要点标注来源。</div>
          <div className="task"><input id="topicAsk" value={q} placeholder="例如：这些材料之间有什么分歧？" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }} /><button id="topicAskBtn" className="primary" disabled={busy || !q.trim()} onClick={ask}>提问</button></div>
          {runs.map((r, i) => <div className="run" key={i} data-topic-run>{r.q && <div className="q">{r.q}</div>}{(r.text || !r.done) ? <div className="txt md">{renderMd(r.text)}{!r.done && <span className="caret">▍</span>}</div> : null}{r.error && <div className="err">{r.error}</div>}</div>)}
        </section>

        <section className="tsec"><h4>划线与批注 <small>{annotations.length}</small></h4>
          {annotations.length === 0 && <div className="muted">暂无</div>}
          {annotations.map(it => <div key={it.id} className="titem clickable" onClick={() => onLocate(it)}><span className="badge">{it.label}</span><span className="tsrc">《{it.source_title}》</span><span className="ttext">{it.text}{it.note && <span className="tnote">　我的笔记：{it.note}</span>}</span></div>)}
        </section>
        <section className="tsec"><h4>收藏 <small>{favorites.length}</small></h4>
          {favorites.length === 0 && <div className="muted">暂无</div>}
          {favorites.map(it => <div key={it.id} className="titem clickable" onClick={() => onLocate(it)}><span className="badge fav">收藏</span><span className="tsrc">《{it.source_title}》</span><span className="ttext">{it.text}</span></div>)}
        </section>
      </div>
    </div>
  )
}
