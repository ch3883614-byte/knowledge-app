import { useEffect, useRef, useState } from 'react'
import EpubReader, { HIGHLIGHT_COLOR, UNDERLINE_COLOR } from './reader/EpubReader'
import PdfReader from './reader/PdfReader'
import SelectionMenu from './ui/SelectionMenu'
import AiPanel from './ui/AiPanel'
import Sidebar from './ui/Sidebar'
import ReaderToolbar from './ui/ReaderToolbar'
import { addSource, counts, listQA, getDb, listAnnotations, addAnnotationRow, deleteAnnotationRow, listSources, loadDbFromDisk,
  listFavorites, addFavorite, deleteFavoriteRow, updateAnnotationNote, updateSourceLocation, getSourceLocation, latestConceptGraph,
  listTopics, renameTopic, deleteTopic, classifiedItems, setTopicFor, type Topic, type ClassifiedItem } from './store/db'
import { classifyPending } from './ai/classify'
import { detectMode, aiConfig, streamChat } from './ai/client'
import TopicPage from './ui/TopicPage'
import GlobalGraph from './graph/GlobalGraph'
import SearchOverlay from './ui/SearchOverlay'
import RecordsPage, { type RecordsKind } from './ui/RecordsPage'
import { buildExport, getTranslations, saveTranslation, clearTranslations, logOp, type SearchHit } from './store/db'
import { translateBatchPrompt, translationTargetFor } from './ai/prompts'
import Drawer, { loadSettings, THEMES, type Settings } from './ui/Drawer'
import { pickBookFile, openBookByPath, openDroppedFile, isSupportedFile, type OpenedFile } from './store/files'
import { toOpenableFile } from './convert/converters'
import { saveConceptSet } from './store/db'
import type { AnnotationRecord, FavoriteRecord, LocationInfo, ReaderApi, SelectionInfo, Source, SourceType } from './types'
import type { ConceptGraph } from './ai/validate'
import './styles.css'

interface Opened { file: File; source: Source }
type Action = 'ask' | 'summary' | 'graph' | 'highlight' | 'underline' | 'note' | 'favorite'
/** 解析批量译文：{"t":[...]}；长度不符时按行兜底 */
function parseTranslationBatch(raw: string, n: number): string[] {
  const text = raw.trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '')
  try { const obj = JSON.parse(text); const t = obj?.t ?? obj?.translations ?? obj; if (Array.isArray(t)) return t.map(x => String(x)) } catch { /* fallthrough */ }
  return [...text.matchAll(/^\[?\d+\]?[.、:：]\s*(.+)$/gm)].map(m => m[1]).slice(0, n)
}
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
  const [classified, setClassified] = useState<ClassifiedItem[]>([])
  const [classStatus, setClassStatus] = useState('')
  const [viewTopicId, setViewTopicId] = useState<string | null>(null) // 非空时主区域显示议题页
  const [notice, setNotice] = useState('')
  const classifyingRef = useRef(false)
  const [activeAnno, setActiveAnno] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<SelectionInfo | null>(null)
  const [fontSize, setFontSize] = useState(17)
  const [pdfScale, setPdfScale] = useState(1.4)
  const scaleBeforeFitRef = useRef(0) // 开对照翻译前记下缩放，关掉时还原
  const pdfRatioById = useRef(new Map<string, number>()) // PDF 页内相对位置：从记录页等处回到阅读时停在同一处
  const [flow, setFlow] = useState<'scrolled' | 'paginated'>(loadSettings().defaultFlow)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [globalOpen, setGlobalOpen] = useState(false)
  const [lastGraph, setLastGraph] = useState<ConceptGraph | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [viewRecords, setViewRecords] = useState<RecordsKind | null>(null) // 非空时主区域显示记录页
  // 整页对照翻译：开关 / 目标语言 / 已缓存译文
  const [trOn, setTrOn] = useState(localStorage.getItem('ks.tr.on') === '1')
  const [trTarget, setTrTarget] = useState<string>(localStorage.getItem('ks.translate.target') || 'auto')
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const trInflight = useRef(new Set<string>())
  const translationsRef = useRef(translations); translationsRef.current = translations
  const [drawerTab, setDrawerTab] = useState<'favorites' | 'settings'>('favorites')
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [settingsVersion, setSettingsVersion] = useState(0)
  const [loc, setLoc] = useState<LocationInfo | null>(null)
  const [sideW, setSideW] = useState(220), [panelW, setPanelW] = useState(400)
  const [sideOpen, setSideOpen] = useState(true), [panelOpen, setPanelOpen] = useState(true)
  const apiRef = useRef<ReaderApi | null>(null)
  const [readerApi, setReaderApi] = useState<ReaderApi | null>(null)
  const [pdfApi, setPdfApi] = useState<{ applyAnnotations: (l: AnnotationRecord[]) => void; goToPage?: (n: number) => void } | null>(null)
  const filesById = useRef(new Map<string, File>())
  const pendingGoTo = useRef<string | null>(null)
  const locById = useRef(new Map<string, string>())
  const openedRef = useRef<Opened | null>(null)
  openedRef.current = opened
  const saveLocTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = async () => setDbCounts(await counts())
  // v0.12.0 的译文因原文被截断而不完整：升级后清空一次，重新按需生成
  useEffect(() => { if (localStorage.getItem('ks.tr.v') !== '2') { localStorage.setItem('ks.tr.v', '2'); clearTranslations().then(() => setTranslations({})).catch(() => {}) } }, [])
  // 切换书时载入该书的已缓存译文
  useEffect(() => { const id = openedRef.current?.source.id; setTranslations({}); trInflight.current.clear(); if (id) getTranslations(id).then(setTranslations).catch(() => {}) }, [opened?.source.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const onNeedTranslation = async (items: Array<{ href: string; key: string; text: string }>, force = false) => {
    const src = openedRef.current?.source; if (!src) return
    const todo = items.filter(it => !trInflight.current.has(it.key) && (force || !translationsRef.current[it.key])); if (!todo.length) return
    todo.forEach(it => trInflight.current.add(it.key))
    if (force) { setTranslations(prev => { const n = { ...prev }; todo.forEach(it => { delete n[it.key] }); return n }) }
    const cfg = aiConfig(); const mode = detectMode()
    // 按长度自适应分批：每批最多 4 段且合计不超过 ~5000 字符
    const chunks: typeof todo[] = []; let cur: typeof todo = [], len = 0
    for (const it of todo) { if (cur.length && (cur.length >= 4 || len + it.text.length > 5000)) { chunks.push(cur); cur = []; len = 0 } cur.push(it); len += it.text.length }
    if (cur.length) chunks.push(cur)
    for (const chunk of chunks) {
      const dir = translationTargetFor(chunk[0].text, trTarget as any)
      const t0 = performance.now()
      try {
        const raw = await streamChat(translateBatchPrompt(chunk.map(c => c.text), dir.target, dir.source, force ? 'plain' : undefined), { mode, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model, json: true, onDelta: () => {} })
        const arr: string[] = parseTranslationBatch(raw, chunk.length)
        chunk.forEach((c, j) => { saveTranslation(src.id, c.href, c.key, c.text, arr[j] || '__err__').catch(() => {}) })
        setTranslations(prev => { const n = { ...prev }; chunk.forEach((c, j) => { n[c.key] = arr[j] || '__err__' }); return n })
        await logOp('translate-page', cfg.model, mode, Math.round(performance.now() - t0))
      } catch (e) {
        setTranslations(prev => { const n = { ...prev }; chunk.forEach(c => { n[c.key] = '__err__' }); return n })
      } finally { chunk.forEach(c => trInflight.current.delete(c.key)) }
    }
  }
  const trDoneCount = Object.values(translations).filter(v => v && v !== '__err__').length
  // 译文右键菜单：定位原文 / 重新翻译
  const [trMenu, setTrMenu] = useState<{ x: number; y: number; locate: () => void; retranslate: () => void } | null>(null)
  const onTrContext = (info: { x: number; y: number; locate: () => void; retranslate: () => void }) => setTrMenu(info)
  useEffect(() => {
    const st = settings
    localStorage.setItem('ks.ai.provider', st.provider); localStorage.setItem('ks.ai.base', st.baseUrl); localStorage.setItem('ks.ai.model', st.model)
    localStorage.setItem('ks.ai.key', st.apiKey); localStorage.setItem('ks.ai.mode', st.mode); localStorage.setItem('ks.theme', st.theme)
    localStorage.setItem('ks.autoclassify', st.autoClassify ? '1' : '0'); localStorage.setItem('ks.flow.default', st.defaultFlow)
    const th = THEMES.find(t => t.id === st.theme) ?? THEMES[0]
    document.documentElement.style.setProperty('--reader-bg', th.bg); document.documentElement.style.setProperty('--reader-fg', th.fg ?? '#1A2029')
    setSettingsVersion(v => v + 1)
  }, [settings])
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(v => !v) } }; document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h) }, [])
  // 定位到某本书的某个位置（搜索 / 记录页共用）
  const locateSourceCfi = async (sourceId: string | null, cfi: string | null) => {
    if (!sourceId) { setNotice('这条记录没有关联的原文位置'); return }
    const ok = await openSourceById(sourceId)
    if (!ok) { setNotice('找不到这本书的文件，请重新导入'); return }
    if (cfi) { if (apiRef.current && openedRef.current?.source.id === sourceId) { pendingGoTo.current = cfi; onReady(apiRef.current) } else pendingGoTo.current = cfi }
    setViewTopicId(null); setViewRecords(null)
  }
  const onSearchPick = (h: SearchHit) => {
    setSearchOpen(false)
    if (h.kind === 'topic') { setDrawerTab('favorites'); setDrawerOpen(true); setViewTopicId(h.topic_id); return }
    if (h.kind === 'concept') { setLastGraph({ center: h.title, concepts: [] } as ConceptGraph); setGlobalOpen(true); return }
    if (h.kind === 'source') { locateSourceCfi(h.source_id, null); return }
    locateSourceCfi(h.source_id, h.cfi)
  }
  const doExport = async (): Promise<string> => {
    const { md, json } = await buildExport()
    const stamp = new Date().toISOString().slice(0, 10)
    if ((window as any).__TAURI_INTERNALS__) {
      const { invoke } = await import('@tauri-apps/api/core')
      const enc = new TextEncoder()
      const a = await invoke<string>('write_app_file', { name: `知识库导出-${stamp}.md`, data: Array.from(enc.encode(md)) })
      const b = await invoke<string>('write_app_file', { name: `知识库导出-${stamp}.json`, data: Array.from(enc.encode(json)) })
      return `已导出到数据文件夹：${a} · ${b}`
    }
    for (const [name, text] of [[`知识库导出-${stamp}.md`, md], [`知识库导出-${stamp}.json`, json]] as const) { const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000) }
    return '已下载 2 个文件（Markdown + JSON）'
  }
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 2600); return () => clearTimeout(t) }, [notice])
  const reloadTopics = async () => { setTopics(await listTopics()); setClassified(await classifiedItems()) }
  // AI 自动归类：标注 / 收藏变化后稍等片刻，把未归类条目分批交给模型
  const runClassification = async () => {
    if (classifyingRef.current) return
    classifyingRef.current = true
    try {
      const mode = detectMode()
      const cfg = aiConfig(); const n = await classifyPending({ mode, apiKey: cfg.apiKey, model: cfg.model, onProgress: k => setClassStatus(`AI 正在归类 ${k} 条…`) })
      if (n) setNotice(`AI 已归类 ${n} 条`)
      await reloadTopics(); refresh()
    } catch (e: any) { console.warn('归类失败', e); setClassStatus('归类失败：' + (e.message || e)) }
    finally { classifyingRef.current = false; setTimeout(() => setClassStatus(''), 1500) }
  }
  useEffect(() => { if (!settings.autoClassify) return; const t = setTimeout(runClassification, 1500); return () => clearTimeout(t) }, [annotations, favorites, settings.autoClassify]) // eslint-disable-line react-hooks/exhaustive-deps
  const locateClassified = async (it: ClassifiedItem) => {
    const ok = await openSourceById(it.source_id || '')
    if (!ok) { setNotice('找不到这本书的文件，请重新导入'); return }
    if (apiRef.current && it.cfi) { if (openedRef.current?.source.id === it.source_id) { pendingGoTo.current = it.cfi; onReady(apiRef.current) } else pendingGoTo.current = it.cfi }
  }
  const openTopic = (id: string) => setViewTopicId(id)

  const reloadFavorites = async () => setFavorites(await listFavorites())
  const loadAnns = async (sourceId: string) => setAnnotations(await listAnnotations(sourceId))

  useEffect(() => {
    (async () => {
      await getDb()
      await loadDbFromDisk()
      setSources(await listSources())
      window.__db = { counts, listQA, annotations: async () => (await getDb()).exec('SELECT COUNT(*) FROM annotations')[0]?.values[0]?.[0] ?? 0 } as any
      await reloadFavorites()
      setTopics(await listTopics()); setClassified(await classifiedItems())
      refresh()
    })()
    const close = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (!t || typeof t.closest !== 'function') return
      if (t.closest('.selmenu')) return
      if (trMenu && !t.closest('.trMenu')) setTrMenu(null)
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
    ;(window as any).__openSeq = ((window as any).__openSeq || 0) + 1 // 测试用：一次打开完成
  }

  const onPickFile = async () => {
    const picked = await pickBookFile()
    if (!picked) return
    const type: SourceType = picked.format === 'pdf' ? 'pdf' : 'epub'
    await openFile(picked.file, type, picked.title, 'zh', undefined, picked.path, picked.format)
    if (picked.converted) setNotice(`已在本地把 ${picked.format.toUpperCase()} 转为 EPUB，所有标注功能可用`)
  }

  // 拖放文件到窗口任意位置 → 加入书架并打开（桌面版拿到路径，浏览器里拿到 File 对象）
  const [dropHover, setDropHover] = useState(false)
  const dropImport = async (items: Array<{ path: string } | { file: File }>) => {
    let openedOk = 0, skipped: string[] = []
    for (const it of items) {
      try {
        let o: OpenedFile | null
        if ('path' in it) { if (!isSupportedFile(it.path)) { skipped.push(it.path.split(/[\\/]/).pop() || it.path); continue }; o = await openBookByPath(it.path) }
        else o = await openDroppedFile(it.file)
        if (!o) { skipped.push('file' in it ? it.file.name : it.path); continue }
        await openFile(o.file, o.format === 'pdf' ? 'pdf' : 'epub', o.title, 'zh', undefined, o.path, o.format)
        openedOk++
      } catch (e: any) { skipped.push(('file' in it ? it.file.name : it.path) + '（' + (e.message || '读取失败') + '）') }
    }
    if (skipped.length) setNotice(`未加入：${skipped.join('、')}（支持的格式：epub / pdf / txt / md / docx）`), setTimeout(() => setNotice(''), 6000)
    else if (openedOk > 1) setNotice(`已加入 ${openedOk} 本书，打开的是最后一个`), setTimeout(() => setNotice(''), 3000)
  }
  useEffect(() => {
    if (window.__TAURI_INTERNALS__) { // 桌面版：拖放事件由 Tauri 提供（带文件路径）
      let unlisten: (() => void) | undefined
      ;(async () => {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        unlisten = await getCurrentWindow().onDragDropEvent(({ payload }: any) => {
          if (payload.type === 'enter' || payload.type === 'over') setDropHover(true)
          else if (payload.type === 'leave') setDropHover(false)
          else if (payload.type === 'drop') { setDropHover(false); if (payload.paths?.length) void dropImport(payload.paths.map((p: string) => ({ path: p }))) }
        })
      })()
      return () => { unlisten?.() }
    }
    // 浏览器：HTML5 拖放
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types?.includes('Files')
    const onEnter = (e: DragEvent) => { e.preventDefault(); if (hasFiles(e)) { depth++; setDropHover(true) } }
    const onOver = (e: DragEvent) => e.preventDefault()
    const onLeave = () => { depth = Math.max(0, depth - 1); if (depth === 0) setDropHover(false) }
    const onDrop = (e: DragEvent) => { e.preventDefault(); depth = 0; setDropHover(false); const files = [...(e.dataTransfer?.files ?? [])]; if (files.length) void dropImport(files.map(file => ({ file }))) }
    window.addEventListener('dragenter', onEnter); window.addEventListener('dragover', onOver); window.addEventListener('dragleave', onLeave); window.addEventListener('drop', onDrop)
    return () => { window.removeEventListener('dragenter', onEnter); window.removeEventListener('dragover', onOver); window.removeEventListener('dragleave', onLeave); window.removeEventListener('drop', onDrop) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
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
    if (target && target.startsWith('pdf:page:')) {
      // PDF 条目定位：跳到对应页并短暂高亮该页
      pendingGoTo.current = null
      const n = Number(target.split(':')[2]) || 1
      pdfApi?.goToPage?.(n)
      return
    }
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
    // 需要在右侧面板展示结果的操作：面板收起时自动展开
    if (action === 'ask' || action === 'summary' || action === 'graph' || action === 'note') setPanelOpen(true)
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
    else if (a.cfi.startsWith('pdf:page:')) { const n = Number(a.cfi.split(':')[2]); if (n) apiRef.current?.goToPage?.(n) }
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

  const viewTopic = viewTopicId ? (topics.find(t => t.id === viewTopicId) ?? null) : null
  const gridCls = 'app' + (sideOpen ? '' : ' noSide') + (panelOpen ? '' : ' noPanel')
  const initialCfi = opened ? initialCfiFor(opened.source.id) : null

  return (
    <div className="app-root">
      <header className="topbar">
        <span className="brand" id="brand" title="收藏与设置" onClick={() => { setDrawerTab('favorites'); setDrawerOpen(v => !v) }}><img className="brandIcon" src="/app-icon.png" alt="" />AI Reading Assistant</span>
        <button className="tog" id="togSide" title="显示 / 隐藏书架" onClick={() => setSideOpen(v => !v)}>{sideOpen ? '⇤ 隐藏书架' : '⇥ 书架'}</button>
        <button className="tog" id="togPanel" title="显示 / 隐藏 AI 面板" onClick={() => setPanelOpen(v => !v)}>{panelOpen ? '隐藏面板 ⇥' : '面板 ⇤'}</button>
        {notice && <span className="notice" id="notice">{notice}</span>}
        <nav className="stats">
          {([
            ['sources', '来源', () => setSideOpen(true)], ['qa', '问答', () => { setViewTopicId(null); setViewRecords('qa') }], ['extractions', '抽取', () => { setViewTopicId(null); setViewRecords('extractions') }],
            ['ai_ops', 'AI 调用', () => { setViewTopicId(null); setViewRecords('ops') }], ['annotations', '标注', () => { setDrawerTab('favorites'); setDrawerOpen(true) }],
            ['concepts', '概念库', () => { setViewTopicId(null); setViewRecords('concepts') }], ['topics', '议题', () => { setDrawerTab('favorites'); setDrawerOpen(true) }],
          ] as Array<[string, string, () => void]>).filter(([k]) => k in dbCounts).map(([k, label, go]) => (
            <button key={k} className="stat" data-stat={k} title={'打开' + label} onClick={go}>{label} {dbCounts[k]}</button>
          ))}
          <button className="stat searchBtn" id="searchBtn" title="全库搜索（Ctrl+K）" onClick={() => setSearchOpen(true)}>🔍 搜索</button>
        </nav>
      </header>
      <div className={gridCls} style={{ ['--side-w' as any]: `${sideW}px`, ['--panel-w' as any]: `${panelW}px` }}>
        {sideOpen && <Sidebar sources={sources} currentId={opened?.source.id ?? null} onOpenSource={openSourceById} onPickFile={onPickFile} topics={topics} onOpenTopic={openTopic} />}
        {sideOpen && <Splitter side="left" onResize={x => setSideW(clamp(x, 150, 420))} />}
        <main className="reader" id="reader">
          {viewRecords ? (
            <RecordsPage kind={viewRecords} onBack={() => setViewRecords(null)} onLocate={locateSourceCfi}
              onExploreConcept={name => { setLastGraph({ center: name, concepts: [] } as ConceptGraph); setGlobalOpen(true) }} />
          ) : viewTopic ? (
            <TopicPage topic={viewTopic} items={classified.filter(i => i.topic_path === viewTopic.path || i.topic_path.startsWith(viewTopic.path + ' / '))}
              onRename={async n => { await renameTopic(viewTopic.id, n); await reloadTopics() }}
              onDelete={async () => { await deleteTopic(viewTopic.id); await reloadTopics(); setViewTopicId(null); refresh() }}
              onLocate={locateClassified} />
          ) : (<>
          <button className="tiny backToRead" onClick={() => setViewTopicId(null)} style={{ display: viewTopicId ? '' : 'none' }}>← 返回阅读</button>
          {!opened && <div className="empty"><b>导入一本书，开始阅读。</b><br />点左侧「打开本地文件」，或把文件直接拖进窗口（EPUB / PDF / TXT / MD / DOCX）。<br /><br />选中正文后，菜单里可以 <b>提问、摘要、概念抽取</b>，也可以 <b>高亮、下划线、记笔记、收藏</b>；外语书可打开工具条上的「对照翻译」。</div>}
          {opened && <ReaderToolbar api={readerApi} isPdf={!!isPdf} fontSize={fontSize} pdfScale={pdfScale} flow={flow} loc={loc}
            onFont={d => { const f = fontSize + d; setFontSize(f); apiRef.current?.setFontSize(f) }}
            onFontSet={f => { setFontSize(f); apiRef.current?.setFontSize(f) }}
            onPdfScaleSet={setPdfScale}
            onPdfScale={f => setPdfScale(s => clamp(s * f, 0.6, 3))}
            onFlow={f => { setFlow(f); apiRef.current?.setFlow(f) }}
            trOn={trOn} trTarget={trTarget} trStatus={trOn ? `已译 ${trDoneCount} 段` : ''}
            onTrToggle={() => setTrOn(v => { const nv = !v; localStorage.setItem('ks.tr.on', nv ? '1' : '0'); if (isPdf) { if (nv) { scaleBeforeFitRef.current = pdfScale; setTimeout(() => { const s = apiRef.current?.fitWidth?.(); if (s) setPdfScale(s) }, 80) } else if (scaleBeforeFitRef.current) { setPdfScale(scaleBeforeFitRef.current); scaleBeforeFitRef.current = 0 } } return nv })}
            onTrTarget={v => { setTrTarget(v); localStorage.setItem('ks.translate.target', v) }} />}
          {opened && !isPdf && <EpubReader key={opened.source.id} file={opened.file} annotations={[...annotations, ...favOutlines]} initialCfi={initialCfi} theme={THEMES.find(t => t.id === settings.theme) ?? THEMES[0]}
            onSelect={s => { (window as any).__lastSel = s; setSel(s); setMenuVisible(true); refresh() }}
            onRelocate={onRelocate} onAnnotationClick={cfi => { const a = annotations.find(x => x.cfi === cfi); if (a) onGoToAnnotation(a) }} onReady={onReady}
            translation={{ on: trOn, target: trTarget === 'auto' ? '中文' : trTarget }} translations={translations} onNeedTranslation={onNeedTranslation} onTrContext={onTrContext} />}
          {opened && isPdf && <PdfReader key={opened.source.id} file={opened.file} scale={pdfScale} annotations={pdfAnns} initialPage={/^page:\d+$/.test(locById.current.get(opened.source.id) || '') ? Number(locById.current.get(opened.source.id)!.slice(5)) : 1}
            initialRatio={pdfRatioById.current.get(opened.source.id) ?? 0}
            onContext={ctx => setSel(s => s ? { ...s, ctx: { ...(s.ctx ?? {}), ...ctx } } : s)}
            onSelect={s => { setSel(s); setMenuVisible(true); refresh() }}
            translation={{ on: trOn, target: trTarget === 'auto' ? '中文' : trTarget }} translations={translations} onNeedTranslation={onNeedTranslation} onTrContext={onTrContext}
            onPageChange={(cur, total, ratio) => { setLoc({ cfi: `page:${cur}`, fraction: total ? cur / total : 0, label: String(cur), total }); const src = openedRef.current?.source; if (src && total) { locById.current.set(src.id, `page:${cur}`); if (typeof ratio === 'number' && ratio) pdfRatioById.current.set(src.id, ratio); updateSourceLocation(src.id, `page:${cur}`) } }}
            onReady={api => { setPdfApi(api); const merged = { ...(apiRef.current ?? ({} as ReaderApi)), goLeft: api.goLeft, goRight: api.goRight, goToPage: api.goToPage, fitWidth: api.fitWidth } as ReaderApi; apiRef.current = merged; setReaderApi(merged) }} />}
          </>)}
        </main>
        {panelOpen && <Splitter side="right" onResize={x => setPanelW(clamp(window.innerWidth - x, 280, 760))} />}
        {panelOpen && <AiPanel onExplore={() => setGlobalOpen(true)} source={opened?.source ?? null} sel={sel} pending={pending} annotations={annotations} activeAnnotationId={activeAnno} noteDraft={noteDraft}
          onSaveNote={onSaveNote} onUpdateNote={async (id, text) => { await updateAnnotationNote(id, text); setAnnotations(a => a.map(x => x.id === id ? { ...x, note: text } : x)) }}
          onDeleteAnnotation={onDeleteAnnotation} onGoToAnnotation={onGoToAnnotation}
          initialGraph={initialGraph} onGraphSaved={refresh} onLocateCfi={cfi => apiRef.current?.goTo(cfi)} settingsVersion={settingsVersion} onGraphChange={setLastGraph}
/>}
      </div>
      {dropHover && <div className="dropMask" id="dropMask"><div className="dropCard">松开，加入书架<small>epub · pdf · txt · md · docx</small></div></div>}
      {menuVisible && <SelectionMenu sel={sel} onAction={onAction} onClose={() => setMenuVisible(false)} />}
      {trMenu && <div className="trMenu" id="trMenu" style={{ left: trMenu.x, top: trMenu.y }}
        onPointerDown={e => e.stopPropagation()}>
        <button id="trLocate" onClick={() => { trMenu.locate(); setTrMenu(null) }}>定位原文</button>
        <button id="trRetranslate" onClick={() => { trMenu.retranslate(); setTrMenu(null); setNotice('已请求重新翻译：这次会用更易懂、更短句的译法'); setTimeout(() => setNotice(''), 2500) }}>重新翻译</button>
      </div>}
      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} onPick={onSearchPick} />
      {globalOpen && <GlobalGraph seed={lastGraph} onClose={() => setGlobalOpen(false)} onChanged={() => refresh()} />}
      <Drawer open={drawerOpen} initialTab={drawerTab} onClose={() => setDrawerOpen(false)} topics={topics} classified={classified} classStatus={classStatus}
        settings={settings} onChange={patch => setSettings(st => ({ ...st, ...patch }))} onExport={doExport}
        onLocateClassified={locateClassified} onMoveClassified={async (it, tid) => { await setTopicFor(it.kind, it.id, tid); await reloadTopics() }}
        onRenameTopic={async (id, n) => { await renameTopic(id, n); await reloadTopics() }} onDeleteTopic={async id => { await deleteTopic(id); await reloadTopics(); refresh() }} />
    </div>
  )
}
