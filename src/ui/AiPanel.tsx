// AI 面板：对话 / 摘要 / 翻译 / 概念抽取。全部流式输出；结果写入 SQLite。
import { useEffect, useRef, useState } from 'react'
import { streamChat, detectMode, DEFAULT_MODEL } from '../ai/client'
import { askPrompt, summaryPrompt, translatePrompt, extractPrompt } from '../ai/prompts'
import { parseConceptGraph, type ConceptGraph } from '../ai/validate'
import { addAnchor, saveQA, saveExtraction, logOp } from '../store/db'
import type { SelectionInfo, Source } from '../types'

type Tab = 'ask' | 'summary' | 'translate' | 'graph'

interface Props {
  source: Source | null
  sel: SelectionInfo | null
  pending?: { action: Tab; nonce: number } | null
}

interface Run { tab: Tab; question?: string; text: string; done: boolean; error?: string; graph?: ConceptGraph }

export default function AiPanel({ source, sel, pending }: Props) {
  const [tab, setTab] = useState<Tab>('ask')
  const [mode, setMode] = useState(detectMode())
  const [apiKey, setApiKey] = useState(localStorage.getItem('ks.ai.key') ?? '')
  const [model] = useState(DEFAULT_MODEL)
  const [runs, setRuns] = useState<Run[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => { bodyRef.current?.scrollTo(0, bodyRef.current.scrollHeight) }, [runs])
  useEffect(() => { window.__aiMode = mode }, [mode])

  // 来自选中菜单的动作：提问 / 摘要 / 翻译 / 概念抽取
  const lastNonce = useRef(0)
  useEffect(() => {
    if (!pending || pending.nonce === lastNonce.current) return
    lastNonce.current = pending.nonce
    setTab(pending.action)
    const q = pending.action === 'ask' ? '请解释这段文字的核心意思，并指出它在理论上可能牵涉的概念。' : undefined
    run(pending.action, q) // eslint-disable-line react-hooks/exhaustive-deps
  }, [pending])

  const run = async (t: Tab, question?: string) => {
    if (!sel && t !== 'ask') return
    const text = sel?.text ?? ''
    const messages = t === 'ask' ? askPrompt({ selectedText: text }, question ?? input)
      : t === 'summary' ? summaryPrompt({ selectedText: text })
      : t === 'translate' ? translatePrompt({ selectedText: text })
      : extractPrompt({ selectedText: text })
    const id = runs.length
    setRuns(r => [...r, { tab: t, question, text: '', done: false }])
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const t0 = performance.now()
    let anchorId: string | null = null
    if (source && sel) { try { anchorId = (await addAnchor(source.id, sel.anchor.anchor_type, sel.anchor.value, sel.text)).id } catch (e) { console.warn(e) } }
    try {
      const full = await streamChat(messages, { mode, apiKey, model, json: t === 'graph', signal: ctrl.signal, onDelta: d => setRuns(r => r.map((x, i) => i === id ? { ...x, text: x.text + d } : x)) })
      const ms = Math.round(performance.now() - t0)
      if (t === 'ask') await saveQA(anchorId, question ?? input, full, model, mode)
      if (t === 'summary' || t === 'translate') await saveExtraction(anchorId, t, JSON.stringify({ text: full }))
      if (t === 'graph') {
        try {
          const graph = parseConceptGraph(full)
          await saveExtraction(anchorId, 'concepts', JSON.stringify(graph))
          setRuns(r => r.map((x, i) => i === id ? { ...x, graph } : x))
        } catch (e: any) { setRuns(r => r.map((x, i) => i === id ? { ...x, error: '结构化输出校验失败：' + e.message } : x)) }
      }
      await logOp(t, model, mode, ms)
      setRuns(r => r.map((x, i) => i === id ? { ...x, done: true } : x))
    } catch (e: any) {
      if (e?.name !== 'AbortError') setRuns(r => r.map((x, i) => i === id ? { ...x, error: e.message, done: true } : x))
    } finally { setBusy(false) }
  }

  const onTab = (t: Tab) => { setTab(t) }

  return (
    <aside className="panel">
      <div className="ptabs" id="ptabs">
        {(['ask', 'summary', 'translate', 'graph'] as Tab[]).map(t => (
          <button key={t} data-tab={t} className={tab === t ? 'on' : ''} onClick={() => onTab(t)}>
            {{ ask: '对话', summary: '摘要', translate: '翻译', graph: '概念抽取' }[t]}
          </button>
        ))}
      </div>
      <div className="pscope">
        <span className={'mode ' + mode} title="模拟模式不调用任何外部服务">● {mode === 'mock' ? '模拟模式' : 'DeepSeek 直连'}</span>
        {mode === 'live' && <input className="key" type="password" placeholder="DeepSeek API 密钥" value={apiKey}
          onChange={e => { setApiKey(e.target.value); localStorage.setItem('ks.ai.key', e.target.value) }} />}
        <button className="tiny" onClick={() => { const m = mode === 'mock' ? 'live' : 'mock'; setMode(m); localStorage.setItem('ks.ai.mode', m) }}>切换为{mode === 'mock' ? '直连' : '模拟'}</button>
      </div>
      <div className="pbody" ref={bodyRef} id="pbody">
        {!sel && <div className="hint">在正文中选中一段文字，点击弹出的菜单；也可以直接在下方提问。</div>}
        {sel && <div className="selbox">当前选中：「{sel.text.slice(0, 60)}{sel.text.length > 60 ? '…' : ''}」<span className="anchor">{sel.anchor.anchor_type === 'cfi' ? 'EPUB CFI 锚点' : sel.anchor.value}</span></div>}
        {runs.map((r, i) => (
          <div className="run" key={i} data-run={r.tab}>
            {r.question && <div className="q">{r.question}</div>}
            {r.graph ? (
              <div className="graph-list">
                <div className="center">中心概念：{r.graph.center}</div>
                <ul>{r.graph.concepts.map((c, j) => <li key={j}><b>{c.name}</b><span className="rel">{c.relation}</span><span className="yr">{c.year}</span><span className="src">{c.origin}</span></li>)}</ul>
                <div className="ok">✓ 结构化校验通过，{r.graph.concepts.length} 个概念已写入 SQLite</div>
              </div>
            ) : <pre className="txt">{r.text}{!r.done && <span className="caret">▍</span>}</pre>}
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
