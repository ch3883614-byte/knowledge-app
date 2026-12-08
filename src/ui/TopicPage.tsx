// 议题页：材料 / 摘句与笔记 / 概念 / 问答 四个分区 + 跨材料提问（答案逐条标注来源）
import { useEffect, useRef, useState } from 'react'
import { streamChat, detectMode, DEFAULT_MODEL } from '../ai/client'
import { topicAskPrompt } from '../ai/prompts'
import { saveQA, addToTopic, logOp, type Topic, type TopicItemInfo } from '../store/db'
import renderMd from './renderMd'

interface Props {
  topic: Topic
  items: TopicItemInfo[]
  currentSourceId: string | null
  currentSourceTitle: string | null
  onRename: (name: string, note: string) => void
  onDelete: () => void
  onRemoveItem: (id: string) => void
  onAddCurrentSource: () => void
  onOpenSource: (id: string) => void
  onChanged: () => void
}

interface TRun { q: string; text: string; done: boolean; error?: string }

export default function TopicPage({ topic, items, currentSourceId, currentSourceTitle, onRename, onRemoveItem, onAddCurrentSource, onOpenSource, onChanged, onDelete }: Props) {
  const [name, setName] = useState(topic.name), [note, setNote] = useState(topic.note)
  const [q, setQ] = useState(''), [runs, setRuns] = useState<TRun[]>([]), [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => { setName(topic.name); setNote(topic.note); setRuns([]) }, [topic.id])
  useEffect(() => { bodyRef.current?.scrollTo(0, bodyRef.current.scrollHeight) }, [runs])

  const by = (k: string[]) => items.filter(i => k.includes(i.kind))
  const sources = by(['材料']), excerpts = by(['摘句', '笔记', '划线']), concepts = by(['概念']), qas = by(['问答'])

  const ask = async () => {
    const question = q.trim(); if (!question || busy) return
    setQ(''); const id = runs.length
    setRuns(r => [...r, { q: question, text: '', done: false }]); setBusy(true)
    const mode = detectMode(); const t0 = performance.now()
    try {
      const blocks = await (await import('../store/db')).topicContext(topic.id)
      if (!blocks.length) throw new Error('议题里还没有任何材料或摘句，先把一些内容加进来再提问。')
      const full = await streamChat(topicAskPrompt(question, blocks), { mode, apiKey: localStorage.getItem('ks.ai.key') ?? '', model: DEFAULT_MODEL, onDelta: d => setRuns(r => r.map((x, i) => i === id ? { ...x, text: x.text + d } : x)) })
      const row = await saveQA(null, question, full, DEFAULT_MODEL, mode)
      await addToTopic(topic.id, 'qa', row.id); await logOp('topic-ask', DEFAULT_MODEL, mode, Math.round(performance.now() - t0))
      setRuns(r => r.map((x, i) => i === id ? { ...x, done: true } : x)); onChanged()
    } catch (e: any) { setRuns(r => r.map((x, i) => i === id ? { ...x, error: e.message, done: true } : x)) }
    finally { setBusy(false) }
  }

  return (
    <div className="topicPage" id="topicPage">
      <div className="topicBody" ref={bodyRef}>
        <div className="topicHead">
          <input id="topicName" className="tname" value={name} onChange={e => setName(e.target.value)} placeholder="议题名称" />
          <textarea id="topicNote" className="tnote" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="这个议题在关心什么？（可选）" />
          <div className="tops">
            <button className="primary" id="topicSave" onClick={() => onRename(name.trim() || topic.name, note.trim())}>保存</button>
            <button className="tiny danger" id="topicDelete" onClick={() => { if (confirm('删除这个议题？议题下的条目引用会一并移除（书、摘句本身不删）。')) onDelete() }}>删除议题</button>
          </div>
        </div>

        <section className="tsec">
          <h4>材料 <small>{sources.length}</small></h4>
          {sources.length === 0 && <div className="muted">还没有材料。阅读时把当前的书加入议题，或从摘句、概念、问答侧加入。</div>}
          {sources.map(s => <div key={s.id} className="titem"><span className="badge">书</span><span className="ttext link" onClick={() => onOpenSource(s.ref_id)}>{s.source}</span><button className="tiny danger" onClick={() => onRemoveItem(s.id)}>移除</button></div>)}
          {currentSourceId && !sources.some(s => s.ref_id === currentSourceId) && <button className="tiny" id="topicAddCurrent" onClick={onAddCurrentSource}>把当前打开的《{currentSourceTitle}》加入议题</button>}
        </section>

        <section className="tsec">
          <h4>跨材料提问</h4>
          <div className="muted">基于这个议题里积累的摘句、笔记、概念和历史问答作答，每条要点标注来源。</div>
          <div className="task"><input id="topicAsk" value={q} placeholder="例如：几份材料对「正常」的理解有什么分歧？" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }} /><button id="topicAskBtn" className="primary" disabled={busy || !q.trim()} onClick={ask}>提问</button></div>
          {runs.map((r, i) => <div className="run" key={i} data-topic-run>{r.q && <div className="q">{r.q}</div>}{(r.text || !r.done) ? <div className="txt md">{renderMd(r.text)}{!r.done && <span className="caret">▍</span>}</div> : null}{r.error && <div className="err">{r.error}</div>}</div>)}
        </section>

        <section className="tsec"><h4>摘句与笔记 <small>{excerpts.length}</small></h4>
          {excerpts.length === 0 && <div className="muted">阅读时选中文字 → 菜单里点「加入议题」，或在收藏、笔记页里点「加入议题」。</div>}
          {excerpts.map(s => <div key={s.id} className="titem"><span className="badge">{s.kind}</span><span className="tsrc">《{s.source}》</span><span className="ttext">{s.text}</span><button className="tiny danger" onClick={() => onRemoveItem(s.id)}>移除</button></div>)}
        </section>
        <section className="tsec"><h4>概念 <small>{concepts.length}</small></h4>
          {concepts.length === 0 && <div className="muted">在图谱里点「概念加入议题」。</div>}
          {concepts.map(s => <div key={s.id} className="titem"><span className="badge">概念</span><span className="ttext">{s.text}</span><span className="tsrc">{s.source}</span><button className="tiny danger" onClick={() => onRemoveItem(s.id)}>移除</button></div>)}
        </section>
        <section className="tsec"><h4>问答 <small>{qas.length}</small></h4>
          {qas.length === 0 && <div className="muted">阅读时的提问可以在回答下方点「加入议题」。</div>}
          {qas.map(s => <div key={s.id} className="titem"><span className="badge">问答</span><span className="ttext pre">{s.text}</span><button className="tiny danger" onClick={() => onRemoveItem(s.id)}>移除</button></div>)}
        </section>
      </div>
    </div>
  )
}
