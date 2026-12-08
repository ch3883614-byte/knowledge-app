import { useEffect, useRef, useState } from 'react'
import EpubReader, { HIGHLIGHT_COLOR, UNDERLINE_COLOR } from './reader/EpubReader'
import PdfReader from './reader/PdfReader'
import SelectionMenu from './ui/SelectionMenu'
import AiPanel from './ui/AiPanel'
import Sidebar from './ui/Sidebar'
import ReaderToolbar from './ui/ReaderToolbar'
import { addSource, counts, listQA, getDb, listAnnotations, addAnnotationRow, deleteAnnotationRow, listSources, loadDbFromDisk,
  listFavorites, addFavorite, deleteFavoriteRow, updateAnnotationNote, updateSourceLocation, getSourceLocation, latestConceptGraph,
  listTopics, addTopic, updateTopic, deleteTopic, addToTopic, removeTopicItem, describeTopicItems, linkConceptSetToTopic, type Topic, type TopicItemInfo } from './store/db'
import TopicPage from './ui/TopicPage'
import { pickBookFile, openBookByPath } from './store/files'
import { toOpenableFile } from './convert/converters'
import { saveConceptSet } from './store/db'
import type { AnnotationRecord, FavoriteRecord, LocationInfo, ReaderApi, SelectionInfo, Source, SourceType } from './types'
import type { ConceptGraph } from './ai/validate'
import './styles.css'

interface Opened { file: File; source: Source }
type Action = 'ask' | 'summary' | 'translate' | 'graph' | 'highlight' | 'underline' | 'note' | 'favorite' | 'topic'
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

/** 可拖动的分割线：side='left' 调书架宽度，'right' 调 AI 面板宽度 */
function Splitter({ side, onResize }: { side: 'left' | 'right'; onResize: (clientX: number) => void }) {
  const [on, setOn] = useState(false)
  return (
    <div className={'splitter' + (on ? ' on' : '')} data-split={side}
      onPointerDown={e => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setOn(true) }}
      onPointerMove={e => { if (on) onResize(e.clientX) }}
      onPointerUp={() => setOn(false)} onPointerCancel={() => setOn(false)} />
  )
}

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [opened, setOpened] = useState<Opened | null>(null)
  const [sel, setSel] = useState<SelectionInfo | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [dbCounts, setDbCounts] = useState<Record<string, number>>({})
  const [pending, setPending] = useState<{ action: any; nonce: number } | null>(null)
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([])
  const [favorites, setFavorites] = useState<FavoriteRecord[]>([])
  const [initialGraph, setInitialGraph] = useState<ConceptGraph | null>(null)
  const [topics, setTopics] = useState<Topic[]>([])
  const [currentTopicId, setCurrentTopicId] = useState<string | null>(localStorage.getItem('ks.topic') || null)
  const [viewTopicId, setViewTopicId] = useState<string | null>(null) // 非空时主区域显示议题页
  const [topicItems, setTopicItems] = useState<TopicItemInfo[]>([])
  const [notice, setNotice] = useState('')
  const [activeAnno, setActiveAnno] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<SelectionInfo | null>(null)
  const [fontSize, setFontSize] = useState(17)
  const [pdfScale, setPdfScale] = useState(1.4)
  const [flow, setFlow] = useState<'scrolled' | 'paginated'>('scrolled')
  const [loc, setLoc] = useState<LocationInfo | null>(null)
  const [sideW, setSideW] = useState(220), [panelW, setPanelW] = useState(400)
  const [sideOpen, setSideOpen] = useState(true), [panelOpen, setPanelOpen] = useState(true)
  const apiRef = useRef<ReaderApi | null>(null)
  const [readerApi, setReaderApi] = useState<ReaderApi | null>(null)
  const [pdfApi, setPdfApi] = useState<{ applyAnnotations: (l: AnnotationRecord[]) => void } | null>(null)
  const filesById = useRef(new Map<string, File>())
  const pendingGoTo = useRef<string | null>(null)
  const locById = useRef(new Map<string, string>())
  const openedRef = useRef<Opened | null>(null)
  openedRef.current = opened
  const saveLocTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = async () => setDbCounts(await counts())
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 2600); return () => clearTimeout(t) }, [notice])
  const reloadTopicItems = async (id: string | null) => setTopicItems(id ? await describeTopicItems(id) : [])
  useEffect(() => { localStorage.setItem('ks.topic', currentTopicId ?? ''); if (viewTopicId) reloadTopicItems(viewTopicId) }, [currentTopicId, viewTopicId, dbCounts]) // eslint-disable-line react-hooks/exhaustive-deps
  const chooseTopic = (id: string) => { setCurrentTopicId(id); setViewTopicId(id) }
  const createTopic = async (name: string) => { const t = await addTopic(name.trim()); setTopics(x => [...x, t]); chooseTopic(t.id); refresh() }
  const addCurrentSourceToTopic = async () => { if (!currentTopicId || !opened) return; await addToTopic(currentTopicId, 'source', opened.source.id); refresh(); setNotice('已把当前的书加入议题') }
  const addToCurrentTopic = async (kind: string, refId: string, label = '已加入议题') => { if (!currentTopicId) { setNotice('请先在顶部选择或新建一个议题'); return false } const ok = await addToTopic(currentTopicId, kind, refId); refresh(); setNotice(ok ? label : '这条内容已经在议题里了'); return ok }
  const reloadFavorites = async () => setFavorites(await listFavorites())

  useEffect(() => {
    (async () => {
      await getDb()
      await loadDbFromDisk()
      setSources(await listSources())
      window.__db = { counts, listQA, annotations: async () => (await getDb()).exec('SELECT COUNT(*) FROM annotations')[0]?.values[0]?.[0] ?? 0 } as any
      await reloadFavorites()
      setTopics(await listTopics())
      refresh()
    })()
    const close = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('.selmenu')) return
      if (t.closest('.reader-host')) return // 在正文里按下：可能是重新选择，交给 pointerup 判断
      setMenuVisible(false)
    }
    const closeIfCollapsed = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!t.closest('.reader-host')) return
      const s = window.getSelection()
      if (!s || s.isCollapsed || !s.toString().trim()) setMenuVisible(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('pointerup', closeIfCollapsed)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('pointerup', closeIfCollapsed) }
  }, [])

  const loadAnns = async (sourceId: string) => setAnnotations(await listAnnotations(sourceId))

  const openFile = async (file: File, type: SourceType, title: string, language: string, existing?: Source, path: string | null = null, format: string = type) => {
    let src = existing ?? null
    if (!src) src = await addSource({ type, title, language, file_path: path, format } as any)
    filesById.current.set(src.id, file)
    setViewTopicId(null) // 打开书时回到阅读视图
    if (!locById.current.has(src.id)) { const saved = await getSourceLocation(src.id); if (saved) locById.current.set(src.id, saved) }
    if (!existing) setSources(s => [...s, src!])
    setOpened({ file, source: src })
    setSel(null); setNoteDraft(null); setLoc(null); setPending(null)
    await loadAnns(src.id)
    setInitialGraph(await latestConceptGraph(src.id)) // 恢复这本书最近一次的概念图谱
    refresh()
  }

  const onSample = async (name: string, label: string, type: SourceType) => {
    const res = await fetch(`/samples/${name}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    try {
      const r = toOpenableFile(name, bytes)
      const fmt = name.split('.').pop() ?? 'epub'
      await openFile(r.file, (r.file.name.endsWith('.pdf') ? 'pdf' : 'epub') as SourceType, label, name.includes('jp') ? 'ja' : (name.includes('_en') ? 'en' : 'zh'), undefined, null, fmt)
    } catch (e: any) { alert(e.message) }
  }

  const onPickFile = async () => {
    const picked = await pickBookFile()
    if (!picked) return
    const type: SourceType = picked.format === 'pdf' ? 'pdf' : 'epub'
    await openFile(picked.file, type, picked.title, 'zh', undefined, picked.path, picked.format)
    if (picked.converted) setNotice(`已在本地把 ${picked.format.toUpperCase()} 转为 EPUB，所有标注功能可用`)
  }

  const openSourceById = async (id: string): Promise<boolean> => {
    if (openedRef.current?.source.id === id) return true
    const src = sources.find(s => s.id === id)
    if (!src) return false
    let file = filesById.current.get(id) ?? null
    if (!file && src.file_path) file = (await openBookByPath(src.file_path))?.file ?? null
    if (!file) return false
    await openFile(file, src.type, src.title, src.language ?? 'zh', src, src.file_path)
    return true
  }

  // 记住阅读位置：滚动/翻页时更新，稍后写入数据库
  const onRelocate = (l: LocationInfo) => {
    setLoc(l)
    const src = openedRef.current?.source
    if (!src || !l.cfi) return
    locById.current.set(src.id, l.cfi)
    if (saveLocTimer.current) clearTimeout(saveLocTimer.current)
    saveLocTimer.current = setTimeout(() => { updateSourceLocation(src.id, l.cfi) }, 800)
  }
  const initialCfiFor = (id: string) => locById.current.get(id) ?? null

  const onReady = (api: ReaderApi) => {
    apiRef.current = api; setReaderApi(api)
    const target = pendingGoTo.current
    if (target) {
      pendingGoTo.current = null
      api.goTo(target).then(() => {
        const flash: AnnotationRecord = { id: 'flash', source_id: '', cfi: target, style: 'outline', color: UNDERLINE_COLOR, text_excerpt: '', note: '', created_at: '', updated_at: '' }
        api.addAnnotation(flash)
        setTimeout(() => api.deleteAnnotation(target), 2500)
      }).catch(() => {})
    }
  }

  const isEpubAnchor = (s: SelectionInfo) => s.anchor.anchor_type === 'cfi' && !!s.anchor.value

  const onAction = async (action: Action, s: SelectionInfo) => {
    if (!opened) return
    if (!s.anchor.value && action !== 'ask') return
    if (action === 'highlight' || action === 'underline') {
      const row = await addAnnotationRow({ source_id: opened.source.id, cfi: s.anchor.value, style: action, color: action === 'underline' ? UNDERLINE_COLOR : HIGHLIGHT_COLOR, text_excerpt: s.text, note: '' })
      setAnnotations(a => [...a, row])
      if (isEpubAnchor(s)) apiRef.current?.addAnnotation(row)
      refresh(); return
    }
    if (action === 'favorite') {
      if (!isEpubAnchor(s)) return // PDF 的收藏定位需要页码锚点支持，先只做 EPUB
      await addFavorite(opened.source.id, s.anchor.value, s.text)
      await reloadFavorites(); refresh(); return
    }
    if (action === 'topic') {
      if (!currentTopicId) { setNotice('请先在顶部选择或新建一个议题'); return }
      if (!isEpubAnchor(s)) { setNotice('PDF 暂不支持加入议题（需要 EPUB 的定位锚点）'); return }
      const fid = await addFavorite(opened.source.id, s.anchor.value, s.text)
      await reloadFavorites(); await addToCurrentTopic('favorite', fid, '已作为摘句加入议题'); return
    }
    if (action === 'note') { setNoteDraft(s); setPending({ action: 'notes', nonce: Date.now() }); return }
    setPending({ action, nonce: Date.now() })
  }

  const onSaveNote = async () => {
    if (!noteDraft || !opened || !noteDraft.anchor.value) return
    const text = (document.getElementById('noteDraftInput') as HTMLTextAreaElement)?.value.trim() ?? ''
    const row = await addAnnotationRow({ source_id: opened.source.id, cfi: noteDraft.anchor.value, style: 'highlight', color: HIGHLIGHT_COLOR, text_excerpt: noteDraft.text, note: text })
    setAnnotations(a => [...a, row]); if (isEpubAnchor(noteDraft)) apiRef.current?.addAnnotation(row); setNoteDraft(null); refresh()
  }

  const onDeleteAnnotation = async (id: string) => {
    const a = annotations.find(x => x.id === id)
    if (!a) return
    await deleteAnnotationRow(id)
    setAnnotations(list => list.filter(x => x.id !== id))
    if (a.cfi.startsWith('epubcfi')) apiRef.current?.deleteAnnotation(a.cfi)
    refresh()
  }

  const onGoToAnnotation = (a: AnnotationRecord) => {
    setActiveAnno(a.id)
    if (a.cfi.startsWith('epubcfi')) apiRef.current?.goTo(a.cfi)
    setSel({ text: a.text_excerpt, anchor: { anchor_type: 'cfi', value: a.cfi }, menuX: 0, menuY: 0 })
  }

  const onGoToFavorite = async (f: FavoriteRecord) => {
    const ok = await openSourceById(f.source_id)
    if (!ok) { alert('找不到这本书的文件（可能是文件被移动或删除）。请重新从左侧导入。'); return }
    if (openedRef.current?.source.id === f.source_id && apiRef.current) { pendingGoTo.current = f.cfi; onReady(apiRef.current) }
    else pendingGoTo.current = f.cfi
  }

  const onDeleteFavorite = async (id: string) => { await deleteFavoriteRow(id); await reloadFavorites(); refresh() }

  const isPdf = opened?.source.type === 'pdf'
  const favOutlines: AnnotationRecord[] = favorites.filter(f => f.source_id === opened?.source.id).map(f => ({ id: f.id, source_id: f.source_id, cfi: f.cfi, style: 'outline', color: UNDERLINE_COLOR, text_excerpt: f.text_excerpt, note: '', created_at: f.created_at, updated_at: f.created_at }))
  const pdfAnns = annotations.filter(a => a.cfi.startsWith('pdf:'))

  // PDF 标注变化 → 在文本层上重绘
  useEffect(() => { if (isPdf) pdfApi?.applyAnnotations(pdfAnns) }, [annotations, pdfApi, isPdf]) // eslint-disable-line react-hooks/exhaustive-deps

  const gridCls = 'app' + (sideOpen ? '' : ' noSide') + (panelOpen ? '' : ' noPanel')
  const initialCfi = opened ? initialCfiFor(opened.source.id) : null

  return (
    <div className="app-root">
      <header className="topbar">
        <span className="brand">个人知识系统</span>
        <span className="tag">v0.7 预览版</span>
        <button className="tog" id="togSide" title="显示 / 隐藏书架" onClick={() => setSideOpen(v => !v)}>{sideOpen ? '⇤ 隐藏书架' : '⇥ 书架'}</button>
        <button className="tog" id="togPanel" title="显示 / 隐藏 AI 面板" onClick={() => setPanelOpen(v => !v)}>{panelOpen ? '隐藏面板 ⇥' : '面板 ⇤'}</button>
        <label className="topicSel" title="当前议题：加入议题的内容都会归到这里">议题
          <select id="topicSelect" value={currentTopicId ?? ''} onChange={e => chooseTopic(e.target.value)}>
            <option value="">（未选择）</option>
            {topics.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {notice && <span className="notice" id="notice">{notice}</span>}
        <nav className="stats">
          {Object.entries(dbCounts).map(([k, v]) => <span key={k}>{({ sources: '来源', anchors: '锚点', qa: '问答', extractions: '抽取', ai_ops: 'AI 调用', annotations: '标注', favorites: '收藏', concepts: '概念库', topics: '议题', topic_items: '议题条目' } as Record<string, string>)[k] ?? k} {v}</span>)}
        </nav>
      </header>
      <div className={gridCls} style={{ ['--side-w' as any]: `${sideW}px`, ['--panel-w' as any]: `${panelW}px` }}>
        {sideOpen && <Sidebar sources={sources} currentId={opened?.source.id ?? null} onOpenSample={onSample} onOpenFile={f => openFile(f, f.name.toLowerCase().endsWith('.epub') ? 'epub' : 'pdf', f.name, 'zh')} onOpenSource={openSourceById} onPickFile={onPickFile} topics={topics} currentTopicId={currentTopicId} onOpenTopic={id => { setCurrentTopicId(id); setViewTopicId(id) }} onCreateTopic={createTopic} />}
        {sideOpen && <Splitter side="left" onResize={x => setSideW(clamp(x, 150, 420))} />}
        <main className="reader" id="reader">
          {viewTopicId && topics.find(t => t.id === viewTopicId) ? (
            <TopicPage topic={topics.find(t => t.id === viewTopicId)!} items={topicItems} currentSourceId={opened?.source.id ?? null} currentSourceTitle={opened?.source.title ?? null}
              onRename={async (n, note) => { await updateTopic(viewTopicId, n, note); setTopics(await listTopics()) }}
              onDelete={async () => { await deleteTopic(viewTopicId); const rest = await listTopics(); setTopics(rest); setViewTopicId(null); if (currentTopicId === viewTopicId) setCurrentTopicId(rest[0]?.id ?? null); refresh() }}
              onRemoveItem={async id => { await removeTopicItem(id); refresh() }}
              onAddCurrentSource={addCurrentSourceToTopic}
              onOpenSource={async id => { setViewTopicId(null); await openSourceById(id) }}
              onChanged={() => refresh()} />
          ) : (<>
          <button className="tiny backToRead" onClick={() => setViewTopicId(null)} style={{ display: viewTopicId ? '' : 'none' }}>← 返回阅读</button>
          {!opened && <div className="empty">从左侧打开一个示例文件，或导入你自己的 EPUB / PDF。选中正文后，菜单里可以 提问、摘要、翻译、概念抽取，也可以 高亮、下划线、记笔记、收藏。</div>}
          {opened && <ReaderToolbar api={readerApi} isPdf={!!isPdf} fontSize={fontSize} pdfScale={pdfScale} flow={flow} loc={loc}
            onFont={d => { const f = fontSize + d; setFontSize(f); apiRef.current?.setFontSize(f) }}
            onPdfScale={f => setPdfScale(s => clamp(s * f, 0.6, 3))}
            onFlow={f => { setFlow(f); apiRef.current?.setFlow(f) }} />}
          {opened && !isPdf && <EpubReader key={opened.source.id} file={opened.file} annotations={[...annotations, ...favOutlines]} initialCfi={initialCfi}
            onSelect={s => { (window as any).__lastSel = s; setSel(s); setMenuVisible(true); refresh() }}
            onRelocate={onRelocate} onAnnotationClick={cfi => { const a = annotations.find(x => x.cfi === cfi); if (a) onGoToAnnotation(a) }} onReady={onReady} />}
          {opened && isPdf && <PdfReader key={opened.source.id} file={opened.file} scale={pdfScale} annotations={pdfAnns} initialPage={/^page:\d+$/.test(locById.current.get(opened.source.id) || '') ? Number(locById.current.get(opened.source.id)!.slice(5)) : 1}
            onSelect={s => { setSel(s); setMenuVisible(true); refresh() }}
            onPageChange={(cur, total) => { setLoc({ cfi: `page:${cur}`, fraction: total ? cur / total : 0, label: String(cur), total }); const src = openedRef.current?.source; if (src && total) { locById.current.set(src.id, `page:${cur}`); updateSourceLocation(src.id, `page:${cur}`) } }}
            onReady={api => { setPdfApi(api); const merged = { ...(apiRef.current ?? ({} as ReaderApi)), goLeft: api.goLeft, goRight: api.goRight } as ReaderApi; apiRef.current = merged; setReaderApi(merged) }} />}
          </>)}
        </main>
        {panelOpen && <Splitter side="right" onResize={x => setPanelW(clamp(window.innerWidth - x, 280, 760))} />}
        {panelOpen && <AiPanel source={opened?.source ?? null} sel={sel} pending={pending} annotations={annotations} activeAnnotationId={activeAnno} noteDraft={noteDraft} favorites={favorites}
          onSaveNote={onSaveNote} onUpdateNote={async (id, text) => { await updateAnnotationNote(id, text); setAnnotations(a => a.map(x => x.id === id ? { ...x, note: text } : x)) }}
          onDeleteAnnotation={onDeleteAnnotation} onGoToAnnotation={onGoToAnnotation} onDeleteFavorite={onDeleteFavorite} onGoToFavorite={onGoToFavorite}
          initialGraph={initialGraph} onGraphSaved={refresh} onLocateCfi={cfi => apiRef.current?.goTo(cfi)}
          currentTopicId={currentTopicId} onAddToTopic={addToCurrentTopic} onGraphToTopic={async g => { if (!currentTopicId) { setNotice('请先在顶部选择或新建一个议题'); return } await saveConceptSet(g, opened?.source.id ?? null, null); const n = await linkConceptSetToTopic(g, currentTopicId); refresh(); setNotice(`已把 ${n} 个概念加入议题`) }} />}
      </div>
      {menuVisible && <SelectionMenu sel={sel} onAction={onAction} onClose={() => setMenuVisible(false)} />}
    </div>
  )
}
