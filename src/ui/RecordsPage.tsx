// 记录页：问答记录 / AI 调用日志 / 抽取历史 / 概念库（由顶部计数入口打开）
import { useEffect, useState } from 'react'
import { listQADetail, listOps, listExtractionsFull, listConceptsFull, type QADetail, type OpRecord, type ExtractionRecordFull, type ConceptRecordFull } from '../store/db'

export type RecordsKind = 'qa' | 'ops' | 'extractions' | 'concepts'
const TITLES: Record<RecordsKind, string> = { qa: '问答记录', ops: 'AI 调用日志', extractions: '摘要 · 翻译 · 概念抽取', concepts: '概念库' }
const KIND: Record<string, string> = { ask: '提问', summary: '摘要', translate: '翻译', graph: '概念抽取', 'graph-expand': '概念展开', classify: '归类', 'topic-ask': '议题提问' }

interface Props {
  kind: RecordsKind
  onBack: () => void
  onLocate: (sourceId: string | null, cfi: string | null) => void
  onExploreConcept?: (name: string) => void
}

export default function RecordsPage({ kind, onBack, onLocate, onExploreConcept }: Props) {
  const [qa, setQa] = useState<QADetail[]>([])
  const [ops, setOps] = useState<OpRecord[]>([])
  const [ex, setEx] = useState<ExtractionRecordFull[]>([])
  const [cs, setCs] = useState<ConceptRecordFull[]>([])
  useEffect(() => {
    if (kind === 'qa') listQADetail().then(setQa)
    if (kind === 'ops') listOps().then(setOps)
    if (kind === 'extractions') listExtractionsFull().then(setEx)
    if (kind === 'concepts') listConceptsFull().then(setCs)
  }, [kind])
  const live = ops.filter(o => o.mode === 'live').length
  return (
    <div className="records" id="recordsPage">
      <div className="recordsHead">
        <button className="tiny" id="recordsBack" onClick={onBack}>← 回到阅读</button>
        <h3>{TITLES[kind]}</h3>
        {kind === 'ops' && <span className="muted" id="opsSummary">共 {ops.length} 次 · 真实调用 {live} 次 · 模拟 {ops.length - live} 次</span>}
        {kind === 'qa' && <span className="muted">共 {qa.length} 条</span>}
        {kind === 'extractions' && <span className="muted">共 {ex.length} 条</span>}
        {kind === 'concepts' && <span className="muted">共 {cs.length} 个概念</span>}
      </div>
      <div className="recordsBody">
        {kind === 'qa' && (qa.length === 0 ? <div className="muted">还没有问答</div> : qa.map(q => (
          <div key={q.id} className="rec" data-rec="qa">
            <div className="recHead"><b>{q.question}</b><span className="when">{q.created_at.slice(0, 16).replace('T', ' ')}</span>{q.mode === 'live' ? <span className="badge live">真实</span> : <span className="badge">模拟</span>}</div>
            {q.excerpt && <div className="excerpt">「{q.excerpt.slice(0, 120)}」</div>}
            <div className="recText">{q.answer}</div>
            <div className="recOps"><span className="muted">{q.source_title ? `《${q.source_title}》` : '无选中段落'}{q.model ? ' · ' + q.model : ''}</span>{q.source_id && <button className="tiny" onClick={() => onLocate(q.source_id, q.cfi)}>定位原文</button>}</div>
          </div>
        )))}
        {kind === 'ops' && (ops.length === 0 ? <div className="muted">还没有调用记录</div> : (
          <table className="opsTable" id="opsTable"><thead><tr><th>时间</th><th>功能</th><th>模型</th><th>方式</th><th>耗时</th></tr></thead>
            <tbody>{ops.map(o => <tr key={o.id} data-op={o.kind}><td>{o.created_at.slice(5, 16).replace('T', ' ')}</td><td>{KIND[o.kind] ?? o.kind}</td><td>{o.model || '—'}</td><td>{o.mode === 'live' ? '真实调用' : '模拟'}</td><td>{o.ms ? o.ms + ' ms' : '—'}</td></tr>)}</tbody></table>
        ))}
        {kind === 'extractions' && (ex.length === 0 ? <div className="muted">还没有抽取记录</div> : ex.map(x => (
          <div key={x.id} className="rec" data-rec={x.kind}>
            <div className="recHead"><span className="badge">{x.kind === 'summary' ? '摘要' : x.kind === 'translate' ? '翻译' : '概念抽取'}</span>{x.source_title && <span className="srcTitle">《{x.source_title}》</span>}<span className="when">{x.created_at.slice(0, 16).replace('T', ' ')}</span></div>
            <div className="recText">{x.text}</div>
            {x.source_id && <div className="recOps"><button className="tiny" onClick={() => onLocate(x.source_id, x.cfi)}>定位原文</button></div>}
          </div>
        )))}
        {kind === 'concepts' && (cs.length === 0 ? <div className="muted">概念库还是空的。在右侧「概念」页生成图谱后点「存入概念库」，或在「概念探索」里展开，都会收进来。</div> : (
          <table className="opsTable" id="conceptsTable"><thead><tr><th>概念</th><th>相关于</th><th>年份</th><th>关系</th><th>出处</th><th>来源书</th><th></th></tr></thead>
            <tbody>{cs.map(c => <tr key={c.id} data-concept={c.name}><td><b>{c.name}</b></td><td>{c.center_name}</td><td>{c.year || '—'}</td><td>{c.relation || '—'}</td><td>{c.origin || '—'}</td><td>{c.source_title || '—'}</td><td>{onExploreConcept && <button className="tiny" onClick={() => onExploreConcept(c.name)}>探索</button>}</td></tr>)}</tbody></table>
        ))}
      </div>
    </div>
  )
}
