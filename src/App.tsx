import { useEffect, useRef, useState } from 'react'
import EpubReader, { HIGHLIGHT_COLOR, UNDERLINE_COLOR } from './reader/EpubReader'
import PdfReader from './reader/PdfReader'
import SelectionMenu from './ui/SelectionMenu'
import AiPanel from './ui/AiPanel'
import Sidebar from './ui/Sidebar'
import ReaderToolbar from './ui/ReaderToolbar'
import { addSource, counts, listQA, getDb, listAnnotations, addAnnotationRow, deleteAnnotationRow, listSources, loadDbFromDisk,
  listFavorites, addFavorite, deleteFavoriteRow, favoritesForSource, updateAnnotationNote } from './store/db'
import { pickBookFile, readFileByPath } from './store/files'
import type { AnnotationRecord, FavoriteRecord, LocationInfo, ReaderApi, SelectionInfo, Source, SourceType } from './types'
import './styles.css'

interface Opened { file: File; source: Source }
type Action = 'ask' | 'summary' | 'translate' | 'graph' | 'highlight' | 'underline' | 'note' | 'favorite'

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [opened, setOpened] = useState<Opened | null>(null)
  const [sel, setSel] = useState<SelectionInfo | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [dbCounts, setDbCounts] = useState<Record<string, number>>({})
  const [pending, setPending] = useState<{ action: any; nonce: number } | null>(null)
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([])
  const [favorites, setFavorites] = useState<FavoriteRecord[]>([])
  const [activeAnno, setActiveAnno] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<SelectionInfo | null>(null)
  const [fontSize, setFontSize] = useState(17)
  const [pdfScale, setPdfScale] = useState(1.4)
  const [flow, setFlow] = useState<'scrolled' | 'paginated'>('scrolled')
  const [loc, setLoc] = useState<LocationInfo | null>(null)
  const apiRef = useRef<ReaderApi | null>(null)
  const [readerApi, setReaderApi] = useState<ReaderApi | null>(null)
  const filesById = useRef(new Map<string, File>())
  const pendingGoTo = useRef<string | null>(null)

  const refresh = async () => setDbCounts(await counts())
  const reloadFavorites = async () => setFavorites(await listFavorites())

  useEffect(() => {
    (async () => {
      await getDb()
      await loadDbFromDisk() // 桌面版：从数据文件夹恢复
      setSources(await listSources())
      window.__db = { counts, listQA, annotations: async () => (await getDb()).exec('SELECT COUNT(*) FROM annotations')[0]?.values[0]?.[0] ?? 0 } as any
      await reloadFavorites()
      refresh()
    })()
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.selmenu')) setMenuVisible(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const loadAnns = async (sourceId: string) => setAnnotations(await listAnnotations(sourceId))

  const openFile = async (file: File, type: SourceType, title: string, language: string, existing?: Source, path: string | null = null) => {
    let src = existing ?? null
    if (!src) src = await addSource({ type, title, language, file_path: path })
    filesById.current.set(src.id, file)
    if (!existing) setSources(s => [...s, src!])
    setOpened({ file, source: src })
    setSel(null); setNoteDraft(null); setLoc(null); setPending(null)
    await loadAnns(src.id)
    refresh()
  }

  const onSample = async (name: string, label: string, type: SourceType) => {
    const res = await fetch(`/samples/${name}`)
    const blob = await res.blob()
    await openFile(new File([blob], name, { type: blob.type }), type, label, name.includes('jp') ? 'ja' : 'zh')
  }

  const onPickFile = async () => {
    const picked = await pickBookFile()
    if (!picked) return
    const type = picked.file.name.toLowerCase().endsWith('.epub') ? 'epub' : 'pdf'
    await openFile(picked.file, type, picked.file.name.replace(/\.(epub|pdf)$/i, ''), 'zh', undefined, picked.path)
  }

  /** 打开一本书（会话内缓存的文件，或按记录的路径重新读取），返回是否成功 */
  const openSourceById = async (id: string): Promise<boolean> => {
    if (opened?.source.id === id) return true
    const src = sources.find(s => s.id === id)
    if (!src) return false
    let file = filesById.current.get(id) ?? null
    if (!file && src.file_path) file = await readFileByPath(src.file_path)
    if (!file) return false
    await openFile(file, src.type, src.title, src.language ?? 'zh', src, src.file_path)
    return true
  }

  const onReady = (api: ReaderApi) => {
    apiRef.current = api; setReaderApi(api)
    const target = pendingGoTo.current
    if (target) {
      pendingGoTo.current = null
      api.goTo(target).then(() => {
        // 定位后用细框闪一下，告诉用户"就是这里"
        const flash: AnnotationRecord = { id: 'flash', source_id: '', cfi: target, style: 'outline', color: UNDERLINE_COLOR, text_excerpt: '', note: '', created_at: '', updated_at: '' }
        api.addAnnotation(flash)
        setTimeout(() => api.deleteAnnotation(target), 2500)
      }).catch(() => {})
    }
  }

  const onAction = async (action: Action, s: SelectionInfo) => {
    if (!opened) return
    if (!s.anchor.value && action !== 'ask') return
    if (action === 'highlight' || action === 'underline') {
      const row = await addAnnotationRow({ source_id: opened.source.id, cfi: s.anchor.value, style: action, color: action === 'underline' ? UNDERLINE_COLOR : HIGHLIGHT_COLOR, text_excerpt: s.text, note: '' })
      setAnnotations(a => [...a, row]); apiRef.current?.addAnnotation(row); refresh(); return
    }
    if (action === 'favorite') {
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
    setAnnotations(a => [...a, row]); apiRef.current?.addAnnotation(row); setNoteDraft(null); refresh()
  }

  const onDeleteAnnotation = async (id: string) => {
    const a = annotations.find(x => x.id === id)
    if (!a) return
    await deleteAnnotationRow(id)
    setAnnotations(list => list.filter(x => x.id !== id))
    apiRef.current?.deleteAnnotation(a.cfi)
    refresh()
  }

  const onGoToAnnotation = (a: AnnotationRecord) => {
    setActiveAnno(a.id)
    apiRef.current?.goTo(a.cfi)
    setSel({ text: a.text_excerpt, anchor: { anchor_type: 'cfi', value: a.cfi }, menuX: 0, menuY: 0 })
  }

  const onGoToFavorite = async (f: FavoriteRecord) => {
    const ok = await openSourceById(f.source_id)
    if (!ok) { alert('找不到这本书的文件（可能是文件被移动或删除）。请重新从左侧导入。'); return }
    if (opened?.source.id === f.source_id && apiRef.current && !pendingGoTo.current) {
      // 已打开：直接定位
      pendingGoTo.current = f.cfi
      onReady(apiRef.current)
    } else {
      pendingGoTo.current = f.cfi // 打开完成后由 onReady 处理
    }
  }

  const onDeleteFavorite = async (id: string) => { await deleteFavoriteRow(id); await reloadFavorites(); refresh() }

  const isPdf = opened?.source.type === 'pdf'
  const favOutlines: AnnotationRecord[] = favorites.filter(f => f.source_id === opened?.source.id).map(f => ({ id: f.id, source_id: f.source_id, cfi: f.cfi, style: 'outline', color: UNDERLINE_COLOR, text_excerpt: f.text_excerpt, note: '', created_at: f.created_at, updated_at: f.created_at }))

  return (
    <div className="app-root">
      <header className="topbar">
        <span className="brand">个人知识系统</span>
        <span className="tag">v0.3 预览版</span>
        <nav className="stats">
          {Object.entries(dbCounts).map(([k, v]) => <span key={k}>{({ sources: '来源', anchors: '锚点', qa: '问答', extractions: '抽取', ai_ops: 'AI 调用', annotations: '标注', favorites: '收藏' } as Record<string, string>)[k] ?? k} {v}</span>)}
        </nav>
      </header>
      <div className="app">
        <Sidebar sources={sources} currentId={opened?.source.id ?? null} onOpenSample={onSample} onOpenFile={f => openFile(f, f.name.toLowerCase().endsWith('.epub') ? 'epub' : 'pdf', f.name, 'zh')} onOpenSource={openSourceById} onPickFile={onPickFile} />
        <main className="reader" id="reader">
          {!opened && <div className="empty">从左侧打开一个示例文件，或导入你自己的 EPUB / PDF。选中正文后，菜单里可以 提问、摘要、翻译、概念抽取，也可以 高亮、下划线、记笔记、收藏。</div>}
          {opened && <ReaderToolbar api={isPdf ? null : readerApi} isPdf={!!isPdf} fontSize={fontSize} pdfScale={pdfScale} flow={flow} loc={loc}
            onFont={d => { const f = fontSize + d; setFontSize(f); apiRef.current?.setFontSize(f) }}
            onPdfScale={f => setPdfScale(s => Math.max(0.6, Math.min(3, s * f)))}
            onFlow={f => { setFlow(f); apiRef.current?.setFlow(f) }} />}
          {opened && !isPdf && <EpubReader file={opened.file} annotations={[...annotations, ...favOutlines]} onSelect={s => { (window as any).__lastSel = s; setSel(s); setMenuVisible(true); refresh() }}
            onRelocate={setLoc} onAnnotationClick={cfi => { const a = annotations.find(x => x.cfi === cfi); if (a) onGoToAnnotation(a) }} onReady={onReady} />}
          {opened && isPdf && <PdfReader file={opened.file} onSelect={s => { setSel(s); setMenuVisible(true); refresh() }} onReady={api => { const merged = { ...(apiRef.current ?? ({} as ReaderApi)), setPdfScale: (s: number) => api.setPdfScale(s) } as ReaderApi; apiRef.current = merged; setReaderApi(merged) }} />}
        </main>
        <AiPanel source={opened?.source ?? null} sel={sel} pending={pending} annotations={annotations} activeAnnotationId={activeAnno} noteDraft={noteDraft} favorites={favorites}
          onSaveNote={onSaveNote} onUpdateNote={async (id, text) => { await updateAnnotationNote(id, text); setAnnotations(a => a.map(x => x.id === id ? { ...x, note: text } : x)) }}
          onDeleteAnnotation={onDeleteAnnotation} onGoToAnnotation={onGoToAnnotation} onDeleteFavorite={onDeleteFavorite} onGoToFavorite={onGoToFavorite} />
      </div>
      {menuVisible && <SelectionMenu sel={sel} onAction={onAction} onClose={() => setMenuVisible(false)} />}
    </div>
  )
}
