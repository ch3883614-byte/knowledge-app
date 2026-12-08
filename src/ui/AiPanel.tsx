// AI 面板：对话 / 摘要 / 翻译 / 概念抽取 / 笔记。全部流式输出；结果写入 SQLite。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { streamChat, detectMode, DEFAULT_MODEL } from '../ai/client'
import { askPrompt, summaryPrompt, translatePrompt, extractPrompt, translationTargetFor, type TranslatePref } from '../ai/prompts'
import { parseConceptGraph, type ConceptGraph } from '../ai/validate'
import { extractAroundPrompt } from '../ai/prompts'
import { addAnchor, saveQA, saveExtraction, logOp, saveConceptSet, type Topic, type ClassifiedItem } from '../store/db'
import GraphPanel from '../graph/GraphPanel'
import TopicTree from './TopicTree'
import type { AnnotationRecord, FavoriteRecord, SelectionInfo, Source } from '../types'

type Tab = 'ask' | 'summary' | 'translate' | 'graph' | 'notes' | 'favorites'

interface Props {
  source: Source | null
  sel: SelectionInfo | null
  pending?: { action: Tab; nonce: number } | null
  annotations: AnnotationRecord[]
  activeAnnotationId: string | null
  noteDraft: SelectionInfo | null
  favorites: FavoriteRecord[]
  onSaveNote: (text: string) => void
  onUpdateNote: (id: string, text: string) => void
  onDeleteAnnotation: (id: string) => void
  onGoToAnnotation: (a: AnnotationRecord) => void
  onDeleteFavorite: (id: string) => void
  onGoToFavorite: (f: FavoriteRecord) => void
  initialGraph?: ConceptGraph | null
  onGraphSaved?: () => void
  onLocateCfi?: (cfi: string) => void
  topics?: Topic[]
  classified?: ClassifiedItem[]
  classStatus?: string
  onLocateClassified?: (item: ClassifiedItem) => void
  onMoveClassified?: (item: ClassifiedItem, topicId: string) => void
  onRenameTopic?: (id: string, name: string) => void
  onDeleteTopic?: (id: string) => void
}

interface Run { tab: Tab; question?: string; text: string; done: boolean; error?: string; hint?: string; graph?: ConceptGraph; direction?: string; qaId?: string }

/** 轻量 Markdown 渲染：**粗体**、*斜体*、`代码`、# 标题、- / 1. 列表、空行分段 */
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
      : p.startsWith('`') && p.endsWith('`') ? <code key={i}>{p.slice(1, -1)}</code>
      : p)
}
export function renderMd(text: string): ReactNode[] {
  const out: ReactNode[] = []
  text.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd()
    const h = /^#{1,4}\s+(.*)$/.exec(line)
    if (h) { out.push(<div key={i} className="md-h">{inline(h[1])}</div>); return }
    const li = /^\s*(?:[-*•]|\d+[.、)])\s+(.*)$/.exec(line)
    if (li) { out.push(<div key={i} className="md-li">• {inline(li[1])}</div>); return }
    if (line.trim() === '') { out.push(<div key={i} className="md-gap" />); return }
    out.push(<div key={i} className="md-p">{inline(line)}</div>)
  })
  return out
}

export default function AiPanel({ source, sel, pending, annotations, activeAnnotationId, noteDraft, favorites, onSaveNote, onUpdateNote, onDeleteAnnotation, onGoToAnnotation, onDeleteFavorite, onGoToFavorite, initialGraph, onGraphSaved, onLocateCfi, topics, classified, classStatus, onLocateClassified, onMoveClassified, onRenameTopic, onDeleteTopic }: Props) {
  const [favView, setFavView] = useState<'list' | 'topic'>('topic')
  const [tab, setTab] = useState<Tab>('ask')
  const [mode, setMode] = useState(detectMode())
  const [apiKey, setApiKey] = useState(localStorage.getItem('ks.ai.key') ?? '')
  const [translatePref, setTranslatePref] = useState<TranslatePref>((localStorage.getItem('ks.translate.target') as TranslatePref) || 'auto')
  const [model] = useState(DEFAULT_MODEL)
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

  useEffect(() => { bodyRef.current?.scrollTo(0, bodyRef.current.scrollHeight) }, [runs, noteDraft])
  useEffect(() => { window.__aiMode = mode }, [mode])
  useEffect(() => { setGraphs(initialGraph ? [initialGraph] : []); setGraphSel(null) }, [initialGraph])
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
    const q = pending.action === 'ask' ? '请解释这段文字的核心意思，并指出它在理论上可能牵涉的概念。' : undefined
    run(pending.action, q) // eslint-disable-line react-hooks/exhaustive-deps
  }, [pending])

  const run = async (t: Tab, question?: string) => {
    if (t !== 'ask' && !sel) { pushHint('请先在正文中选中一段文字，再使用这个功能。'); return }
    const text = sel?.text ?? ''
    const q = t === 'ask' ? (question ?? input) : undefined
    const dir = t === 'translate' ? translationTargetFor(text, translatePref) : null
    const messages = t === 'ask' ? askPrompt({ selectedText: text }, q ?? '')
      : t === 'summary' ? summaryPrompt({ selectedText: text })
      : t === 'translate' ? translatePrompt({ selectedText: text, targetLanguage: dir!.target, sourceLanguage: dir!.source })
      : extractPrompt({ selectedText: text })
    const id = runs.length
    setRuns(r => [...r, { tab: t, question: q, text: '', done: false, direction: dir ? `${dir.source} → ${dir.target}` : undefined }])
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const t0 = performance.now()
    let anchorId: string | null = null
    if (source && sel) { try { anchorId = (await addAnchor(source.id, sel.anchor.anchor_type, sel.anchor.value, sel.text)).id } catch (e) { console.warn(e) } }
    try {
      const full = await streamChat(messages, { mode, apiKey, model, json: t === 'graph', signal: ctrl.signal, onDelta: d => setRuns(r => r.map((x, i) => i === id ? { ...x, text: x.text + d } : x)) })
      const ms = Math.round(performance.now() - t0)
      if (t === 'ask') { const row = await saveQA(anchorId, q ?? '', full, model, mode); setRuns(r => r.map((x, i) => i === id ? { ...x, qaId: row.id } : x)) }
      if (t === 'summary' || t === 'translate') await saveExtraction(anchorId, t, JSON.stringify({ text: full }))
      if (t === 'graph') {
        try {
          const graph = parseConceptGraph(full)
          await saveExtraction(anchorId, 'concepts', JSON.stringify(graph))
          setGraphs([graph]); setGraphSel(null); setGraphAnchorCfi(sel?.anchor.anchor_type === 'cfi' ? sel.anchor.value : null)
          setRuns(r => r.map((x, i) => i === id ? { ...x, graph } : x))
        } catch (e: any) { setRuns(r => r.map((x, i) => i === id ? { ...x, error: '结构化输出校验失败：' + e.message } : x)) }
      }
      await logOp(t, model, mode, ms)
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
        {(['ask', 'summary', 'translate', 'graph', 'notes', 'favorites'] as Tab[]).map(t => (
          <button key={t} data-tab={t} className={tab === t ? 'on' : ''} onClick={() => onTab(t)}>
            {{ ask: '对话', summary: '摘要', translate: '翻译', graph: '概念', notes: `笔记${annotations.length ? ' ' + annotations.length : ''}`, favorites: `收藏${favorites.length ? ' ' + favorites.length : ''}` }[t]}
          </button>
        ))}
      </div>
      <div className="pscope">
        <span className={'mode ' + mode} title="模拟模式不调用任何外部服务">● {mode === 'mock' ? '模拟模式' : 'DeepSeek'}</span>
        {mode === 'live' && <input className="key" type="password" placeholder="DeepSeek API 密钥" value={apiKey}
          onChange={e => { setApiKey(e.target.value); localStorage.setItem('ks.ai.key', e.target.value) }} />}
        <button className="tiny" onClick={() => { const m = mode === 'mock' ? 'live' : 'mock'; setMode(m); localStorage.setItem('ks.ai.mode', m) }}>切换为{mode === 'mock' ? '真实调用' : '模拟'}</button>
        <label className="tpref" title="自动：中文译成英文，其他语言一律译成中文">译为
          <select id="translateTarget" value={translatePref} onChange={e => { const v = e.target.value as TranslatePref; setTranslatePref(v); localStorage.setItem('ks.translate.target', v) }}>
            <option value="auto">自动</option><option value="中文">中文</option><option value="英文">英文</option>
          </select>
        </label>
      </div>
      <div className="pbody" ref={bodyRef} id="pbody">
        {tab !== 'notes' && tab !== 'favorites' && !sel && <div className="hint">在正文中选中一段文字后，点击弹出菜单；也可以直接在下方提问。</div>}
        {tab !== 'notes' && tab !== 'favorites' && sel && <div className="selbox">当前选中：「{sel.text.slice(0, 60)}{sel.text.length > 60 ? '…' : ''}」<span className="anchor">{sel.anchor.anchor_type === 'cfi' ? 'EPUB CFI 锚点' : sel.anchor.value}{tab === 'translate' && <span className="dir">　翻译方向：{translationTargetFor(sel.text, translatePref).source} → {translationTargetFor(sel.text, translatePref).target}</span>}</span></div>}
        {tab === 'graph' && (
          <GraphPanel graphs={graphs} selected={graphSel} onSelect={setGraphSel}
            onBack={i => { setGraphs(graphs.slice(0, i + 1)); setGraphSel(null) }}
            onExpand={async (concept) => {
              const full = await streamChat(extractAroundPrompt(concept), { mode, apiKey, model, json: true, onDelta: () => {} })
              const g2 = parseConceptGraph(full)
              setGraphs(gs => [...gs, g2]); setGraphSel(null)
              await logOp('graph-expand', model, mode, 0)
            }}
            onSave={async () => { const n = await saveConceptSet(graphs[graphs.length - 1], source?.id ?? null, null); onGraphSaved?.(); return n }}
            onLocate={() => { if (graphAnchorCfi && onLocateCfi) onLocateCfi(graphAnchorCfi) }}
            canLocate={!!graphAnchorCfi && !!onLocateCfi}
            large={graphLarge} onToggleLarge={() => setGraphLarge(v => !v)} />
        )}
        {tab === 'favorites' && (
          <div className="notes" id="favoritesTab">
            <div className="favViewToggle" id="favViewToggle">
              <button className={favView === 'topic' ? 'on' : ''} data-fav-view="topic" onClick={() => setFavView('topic')}>按议题整体</button>
              <button className={favView === 'list' ? 'on' : ''} data-fav-view="list" onClick={() => setFavView('list')}>按时间列表</button>
            </div>
            {favView === 'topic' && topics && classified && (
              <TopicTree topics={topics} items={classified} status={classStatus ?? ''}
                onLocate={it => onLocateClassified?.(it)} onMove={(it, t) => onMoveClassified?.(it, t)} onRename={(id, n) => onRenameTopic?.(id, n)} onDelete={id => onDeleteTopic?.(id)} />
            )}
            {favView === 'list' && (<>
            <div className="hint">选中正文 → 菜单里点「★ 收藏」。下面是跨书的收藏，点击摘句即可打开所在的书并定位。</div>
            {favorites.length === 0 && <div className="muted">还没有收藏</div>}
            {favorites.map(f => (
              <div key={f.id} className="anno fav" data-fav={f.id}>
                <div className="annoHead"><span className="badge fav">★ 收藏</span><span className="srcTitle" title={f.source_title}>{f.source_title.startsWith('《') ? f.source_title : `《${f.source_title}》`}</span><span className="when">{f.created_at.slice(0, 10)}</span></div>
                <div className="excerpt favText" onClick={() => onGoToFavorite(f)}>{f.text_excerpt}</div>
                <div className="annoOps"><button className="tiny" onClick={() => onGoToFavorite(f)}>定位</button><button className="tiny danger" data-unfav={f.id} onClick={() => onDeleteFavorite(f.id)}>取消收藏</button></div>
              </div>
            ))}
            </>)}
          </div>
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
            {r.direction && <div className="dirline">翻译方向：{r.direction}</div>}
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
