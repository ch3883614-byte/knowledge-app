// AI 面板：对话 / 摘要 / 概念抽取 / 笔记。全部流式输出；结果写入 SQLite。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { streamChat, detectMode, aiConfig, PROVIDERS } from '../ai/client'
import { askPrompt, ASK_LABEL, summaryPrompt, extractPrompt } from '../ai/prompts'
import { parseConceptGraph, type ConceptGraph } from '../ai/validate'
import { extractAroundPrompt } from '../ai/prompts'
import { addAnchor, saveQA, saveExtraction, logOp, saveConceptSet } from '../store/db'
import GraphPanel from '../graph/GraphPanel'
import type { AnnotationRecord, SelectionInfo, Source } from '../types'

type Tab = 'ask' | 'summary' | 'graph' | 'notes'

interface Props {
  source: Source | null
  sel: SelectionInfo | null
  pending?: { action: Tab; nonce: number } | null
  annotations: AnnotationRecord[]
  activeAnnotationId: string | null
  noteDraft: SelectionInfo | null
  onSaveNote: (text: string) => void
  onUpdateNote: (id: string, text: string) => void
  onDeleteAnnotation: (id: string) => void
  onGoToAnnotation: (a: AnnotationRecord) => void
  initialGraph?: ConceptGraph | null
  onGraphSaved?: () => void
  onLocateCfi?: (cfi: string) => void
  settingsVersion?: number // 设置变化时递增，面板据此刷新服务商 / 模式显示
  onGraphChange?: (g: ConceptGraph) => void // 当前图谱变化（供"概念探索"全屏页作为起点）
  onExplore?: () => void // 右侧「概念」栏的「概念探索」按钮
}

interface Run { tab: Tab; question?: string; text: string; done: boolean; error?: string; hint?: string; graph?: ConceptGraph; qaId?: string }
function labelOf(): string { const c = aiConfig(); return (PROVIDERS.find(p => p.id === c.provider)?.name ?? 'AI') + (c.model ? ' · ' + c.model : '') }

/** 轻量 Markdown 渲染：**粗体**、*斜体*、`代码`、# 标题、- / 1. 列表、空行分段 */
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
      : p.startsWith('`') && p.endsWith('`') ? <code key={i}>{p.slice(1, -1)}</code>
      : p)
}
export function renderMd(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const lines = text.split('\n')
  const tableRows: string[] = [] // 累积表格行，整块结束后按"名：值"列表渲染（界面不画表格）
  const flushTable = (key: string) => {
    if (!tableRows.length) return
    const cells = (r: string) => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim())
    tableRows.forEach(r => {
      const c = cells(r)
      if (c.every(x => !x)) return
      out.push(<div key={key + r} className="md-li">• <b>{c[0]}</b>{c.slice(1).length ? '：' + c.slice(1).filter(Boolean).join('、') : ''}</div>)
    })
    tableRows.length = 0
  }
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    if (line.trim().startsWith('|')) {
      if (!/^\s*\|?\s*:?-{2,}/.test(line)) tableRows.push(line) // 跳过分隔行 |---|
      if (i === lines.length - 1) flushTable(`t${i}`)
      return
    }
    flushTable(`t${i}`)
    const h = /^#{1,4}\s+(.*)$/.exec(line)
    if (h) { out.push(<div key={i} className="md-h">{inline(h[1])}</div>); return }
    const li = /^\s*(?:[-*•]|\d+[.、)])\s+(.*)$/.exec(line)
    if (li) { out.push(<div key={i} className="md-li">• {inline(li[1])}</div>); return }
    if (line.trim() === '') { out.push(<div key={i} className="md-gap" />); return }
    out.push(<div key={i} className="md-p">{inline(line)}</div>)
  })
  return out
}

;(window as any).__renderMd = renderMd // 测试用
export default function AiPanel({ source, sel, pending, annotations, activeAnnotationId, noteDraft, onSaveNote, onUpdateNote, onDeleteAnnotation, onGoToAnnotation, initialGraph, onGraphSaved, onLocateCfi, settingsVersion, onGraphChange, onExplore }: Props) {
  const [tab, setTab] = useState<Tab>('ask')
  const [mode, setMode] = useState(detectMode())
  const [cfgLabel, setCfgLabel] = useState(() => labelOf())
  const [runs, setRuns] = useState<Run[]>([])
  const [graphs, setGraphs] = useState<ConceptGraph[]>([])
  const [graphSel, setGraphSel] = useState<string | null>(null)
  const [graphAnchorCfi, setGraphAnchorCfi] = useState<string | null>(null)
  const [graphLarge, setGraphLarge] = useState(false)
  const [input, setInput] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const selRef = useRef(sel); selRef.current = sel // 最新的选区（含稍后补上的语境）

  useEffect(() => { bodyRef.current?.scrollTo(0, bodyRef.current.scrollHeight) }, [runs, noteDraft])
  useEffect(() => { window.__aiMode = mode }, [mode])
  useEffect(() => { setMode(detectMode()); setCfgLabel(labelOf()) }, [settingsVersion])
  useEffect(() => { setGraphs(initialGraph ? [initialGraph] : []); setGraphSel(null) }, [initialGraph])
  useEffect(() => { const g = graphs[graphs.length - 1]; if (g && onGraphChange) onGraphChange(g) }, [graphs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setGraphLarge(false) }; document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h) }, [])
  useEffect(() => { if (noteDraft) setDraft('') }, [noteDraft])

  const pushHint = (text: string, t: Tab = tab) => setRuns(r => [...r, { tab: t, text: '', done: true, hint: text }])

  // 来自选中菜单的动作
  const lastNonce = useRef(0)
  useEffect(() => {
    if (!pending || pending.nonce === lastNonce.current) return
    lastNonce.current = pending.nonce
    setTab(pending.action)
    if (pending.action === 'notes') return // 笔记：由 App 设置 noteDraft，面板显示编辑器
    const q = pending.action === 'ask' ? ASK_LABEL : undefined // 界面上只显示这一句，完整提示词见 prompts.ts
    if (pending.action !== 'ask') { run(pending.action, q); return } // eslint-disable-line react-hooks/exhaustive-deps
    // PDF 正文选区的语境是异步补上的：稍等它到位，提问才带得上所在句 / 所在段
    const nonce = pending.nonce
    void (async () => {
      for (let i = 0; i < 12 && !selRef.current?.ctx && source?.type === 'pdf' && !selRef.current?.translated; i++) await new Promise(r => setTimeout(r, 60))
      if (lastNonce.current !== nonce) return // 期间又来了新的操作
      run('ask', q)
    })()
  }, [pending])

  const run = async (t: Tab, question?: string) => {
    if (t !== 'ask' && !sel) { pushHint('请先在正文中选中一段文字，再使用这个功能。'); return }
    const text = sel?.text ?? ''
    const q = t === 'ask' ? (question ?? input) : undefined
    const messages = t === 'ask' ? askPrompt({ selectedText: text, ...(selRef.current?.ctx ?? {}) }, q ?? '') // 连同选中时的语境（所在句 / 所在段 / 上下段）
      : t === 'summary' ? summaryPrompt({ selectedText: text })
      : extractPrompt({ selectedText: text })
    const id = runs.length
    setRuns(r => [...r, { tab: t, question: q, text: '', done: false }])
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const t0 = performance.now()
    let anchorId: string | null = null
    if (source && sel) { try { anchorId = (await addAnchor(source.id, sel.anchor.anchor_type, sel.anchor.value, sel.text)).id } catch (e) { console.warn(e) } }
    try {
      const cfg = aiConfig()
      const full = await streamChat(messages, { mode, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model, json: t === 'graph', signal: ctrl.signal, onDelta: d => setRuns(r => r.map((x, i) => i === id ? { ...x, text: x.text + d } : x)) })
      const ms = Math.round(performance.now() - t0)
      if (t === 'ask') { const row = await saveQA(anchorId, q ?? '', full, cfg.model, mode); setRuns(r => r.map((x, i) => i === id ? { ...x, qaId: row.id } : x)) }
      if (t === 'summary') await saveExtraction(anchorId, t, JSON.stringify({ text: full }))
      if (t === 'graph') {
        try {
          const graph = parseConceptGraph(full)
          await saveExtraction(anchorId, 'concepts', JSON.stringify(graph))
          setGraphs([graph]); setGraphSel(null); setGraphAnchorCfi(sel?.anchor.anchor_type === 'cfi' ? sel.anchor.value : null)
          setRuns(r => r.map((x, i) => i === id ? { ...x, graph } : x))
        } catch (e: any) { setRuns(r => r.map((x, i) => i === id ? { ...x, error: '结构化输出校验失败：' + e.message } : x)) }
      }
      await logOp(t, cfg.model, mode, ms)
      setRuns(r => r.map((x, i) => i === id ? { ...x, done: true } : x))
    } catch (e: any) {
      if (e?.name !== 'AbortError') setRuns(r => r.map((x, i) => i === id ? { ...x, error: e.message, done: true } : x))
    } finally { setBusy(false) }
  }

  const onTab = (t: Tab) => {
    setTab(t)
    if (t !== 'ask' && t !== 'notes' && !sel && !busy) pushHint('请先在正文中选中一段文字，再使用这个功能。', t)
  }

  const visibleRuns = runs.filter(r => r.tab === tab)

  return (
    <aside className="panel">
      <div className="ptabs" id="ptabs">
        {(['ask', 'summary', 'graph', 'notes'] as Tab[]).map(t => (
          <button key={t} data-tab={t} className={tab === t ? 'on' : ''} onClick={() => onTab(t)}>
            {{ ask: '对话', summary: '摘要', graph: '概念', notes: `笔记${annotations.length ? ' ' + annotations.length : ''}` }[t]}
          </button>
        ))}
      </div>
      <div className="pscope">
        <span className={'mode ' + mode} title="AI 配置在左上角「AI Reading Assistant」→ 设置">● {mode === 'mock' ? '模拟模式' : cfgLabel}</span>
      </div>
      <div className="pbody" ref={bodyRef} id="pbody">
        {tab !== 'notes' && !sel && <div className="hint">在正文中选中一段文字后，点击弹出菜单；也可以直接在下方提问。</div>}
        {tab !== 'notes' && sel && <div className="selbox">当前选中{sel.translated ? <span className="trTag">译文</span> : null}：「{sel.text.slice(0, 60)}{sel.text.length > 60 ? '…' : ''}」<span className="anchor">{sel.anchor.anchor_type === 'cfi' ? 'EPUB CFI 锚点' : sel.anchor.value}</span></div>}
        {tab === 'graph' && (
          <GraphPanel graphs={graphs} selected={graphSel} onSelect={setGraphSel}
            onBack={i => { setGraphs(graphs.slice(0, i + 1)); setGraphSel(null) }}
            onExpand={async (concept) => {
              const cfg = aiConfig()
              const full = await streamChat(extractAroundPrompt(concept), { mode, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model, json: true, onDelta: () => {} })
              const g2 = parseConceptGraph(full)
              setGraphs(gs => [...gs, g2]); setGraphSel(null)
              await logOp('graph-expand', cfg.model, mode, 0)
            }}
            onSave={async () => { const n = await saveConceptSet(graphs[graphs.length - 1], source?.id ?? null, null); onGraphSaved?.(); return n }}
            onLocate={() => { if (graphAnchorCfi && onLocateCfi) onLocateCfi(graphAnchorCfi) }}
            canLocate={!!graphAnchorCfi && !!onLocateCfi}
            large={graphLarge} onToggleLarge={() => setGraphLarge(v => !v)} onExplore={onExplore} />
        )}
        {tab === 'notes' && (
          <div className="notes" id="notesTab">
            {noteDraft && (
              <div className="noteDraft" id="noteDraft">
                <div className="selbox">为这段文字写笔记：「{noteDraft.text.slice(0, 50)}{noteDraft.text.length > 50 ? '…' : ''}」</div>
                <textarea id="noteDraftInput" placeholder="写下你的想法…" value={draft} onChange={e => setDraft(e.target.value)} rows={4} />
                <button id="noteDraftSave" className="primary" disabled={!draft.trim()} onClick={() => onSaveNote(draft.trim())}>保存笔记</button>
              </div>
            )}
            {!noteDraft && <div className="hint">选中正文 → 菜单里点「笔记」。下面是本书已有的高亮、下划线与笔记，点击可定位。</div>}
            {annotations.length === 0 && <div className="muted">本书还没有标注</div>}
            {annotations.map(a => (
              <div key={a.id} className={'anno' + (a.id === activeAnnotationId ? ' on' : '')} data-anno={a.id}>
                <div className="annoHead"><span className={'badge ' + a.style}>{a.style === 'underline' ? '下划线' : '高亮'}</span><span className="excerpt" onClick={() => onGoToAnnotation(a)}>{a.text_excerpt.slice(0, 50)}{a.text_excerpt.length > 50 ? '…' : ''}</span></div>
                <textarea className="annoNote" rows={2} placeholder="添加备注…" defaultValue={a.note} onBlur={e => { if (e.target.value !== (a.note ?? '')) onUpdateNote(a.id, e.target.value) }} />
                <div className="annoOps"><button className="tiny" onClick={() => onGoToAnnotation(a)}>定位</button><button className="tiny danger" data-del={a.id} onClick={() => onDeleteAnnotation(a.id)}>删除</button></div>
              </div>
            ))}
          </div>
        )}
        {visibleRuns.map((r, i) => (
          <div className="run" key={i} data-run={r.tab}>
            {r.hint && <div className="hintbox">{r.hint}</div>}
            {r.question && <div className="q">{r.question}</div>}

            {r.graph ? (
              <div className="ok" id="graphDone">✓ 已生成图谱：中心「{r.graph.center}」，{r.graph.concepts.length} 个概念。点击节点查看详情，「继续展开」可再抽一层。</div>
            ) : (r.text || !r.done) ? <div className="txt md">{renderMd(r.text)}{!r.done && <span className="caret">▍</span>}</div> : null}
            {r.error && <div className="err">{r.error}</div>}
          </div>
        ))}
      </div>
      <div className="pinput">
        <input id="chatInput" value={input} placeholder={sel ? '就选中内容提问…' : '输入问题…'} onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && input.trim() && !busy) { run('ask'); setInput('') } }} />
        <button id="chatSend" disabled={busy || !input.trim()} onClick={() => { run('ask'); setInput('') }}>发送</button>
        {busy && <button className="tiny" onClick={() => abortRef.current?.abort()}>停止</button>}
      </div>
    </aside>
  )
}
