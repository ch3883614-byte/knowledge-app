import { useEffect, useRef, useState } from 'react'
import EpubReader, { HIGHLIGHT_COLOR, UNDERLINE_COLOR } from './reader/EpubReader'
import PdfReader from './reader/PdfReader'
import SelectionMenu from './ui/SelectionMenu'
import AiPanel from './ui/AiPanel'
import Sidebar from './ui/Sidebar'
import ReaderToolbar from './ui/ReaderToolbar'
import { addSource, counts, listQA, getDb, listAnnotations, addAnnotationRow, deleteAnnotationRow, listSources, loadDbFromDisk } from './store/db'
import type { AnnotationRecord, LocationInfo, ReaderApi, SelectionInfo, Source, SourceType } from './types'
import './styles.css'

interface Opened { file: File; source: Source }
type Action = 'ask' | 'summary' | 'translate' | 'graph' | 'highlight' | 'underline' | 'note'

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [opened, setOpened] = useState<Opened | null>(null)
  const [sel, setSel] = useState<SelectionInfo | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [dbCounts, setDbCounts] = useState<Record<string, number>>({})
  const [pending, setPending] = useState<{ action: any; nonce: number } | null>(null)
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([])
  const [activeAnno, setActiveAnno] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<SelectionInfo | null>(null)
  const [fontSize, setFontSize] = useState(17)
  const [pdfScale, setPdfScale] = useState(1.4)
  const [flow, setFlow] = useState<'scrolled' | 'paginated'>('scrolled')
  const [loc, setLoc] = useState<LocationInfo | null>(null)
  const apiRef = useRef<ReaderApi | null>(null)
  const [readerApi, setReaderApi] = useState<ReaderApi | null>(null)
  const filesById = useRef(new Map<string, File>())

  const refresh = async () => setDbCounts(await counts())
  useEffect(() => {
    (async () => {
      await getDb()
      await loadDbFromDisk() // 桌面版：从数据文件夹恢复
      setSources(await listSources())
      window.__db = { counts, listQA, annotations: async () => (await getDb()).exec('SELECT COUNT(*) FROM annotations')[0]?.values[0]?.[0] ?? 0 } as any
      refresh()
    })()
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.selmenu')) setMenuVisible(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const loadAnns = async (sourceId: string) => setAnnotations(await listAnnotations(sourceId))

  const openFile = async (file: File, type: SourceType, title: string, language: string, existing?: Source) => {
    const src = existing ?? await addSource({ type, title, language, file_path: null })
    filesById.current.set(src.id, file)
    if (!existing) setSources(s => [...s, src])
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

  const onOpenSource = async (id: string) => {
    const file = filesById.current.get(id)
    const src = sources.find(s => s.id === id)
    if (!file || !src) return
    await openFile(file, src.type, src.title, src.language ?? 'zh', src)
  }

  const onReady = (api: ReaderApi) => { apiRef.current = api; setReaderApi(api) }

  const onAction = async (action: Action, s: SelectionInfo) => {
    if (!opened) return
    if (action === 'highlight' || action === 'underline') {
      if (!s.anchor.value) return
      const row = await addAnnotationRow({ source_id: opened.source.id, cfi: s.anchor.value, style: action, color: action === 'underline' ? UNDERLINE_COLOR : HIGHLIGHT_COLOR, text_excerpt: s.text, note: '' })
      setAnnotations(a => [...a, row])
      apiRef.current?.addAnnotation(row)
      refresh()
      return
    }
    if (action === 'note') { setNoteDraft(s); setPending({ action: 'notes', nonce: Date.now() }); return }
    setPending({ action, nonce: Date.now() })
  }

  const onSaveNote = async () => {
    if (!noteDraft || !opened) return
    const text = (document.getElementById('noteDraftInput') as HTMLTextAreaElement)?.value.trim() ?? ''
    if (!noteDraft.anchor.value) return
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

  const isPdf = opened?.source.type === 'pdf'

  return (
    <div className="app-root">
      <header className="topbar">
        <span className="brand">个人知识系统</span>
        <span className="tag">v0.2 预览版</span>
        <nav className="stats">
          {Object.entries(dbCounts).map(([k, v]) => <span key={k}>{({ sources: '来源', anchors: '锚点', qa: '问答', extractions: '抽取', ai_ops: 'AI 调用', annotations: '标注' } as Record<string, string>)[k] ?? k} {v}</span>)}
        </nav>
      </header>
      <div className="app">
        <Sidebar sources={sources} currentId={opened?.source.id ?? null} onOpenSample={onSample} onOpenFile={f => openFile(f, f.name.toLowerCase().endsWith('.epub') ? 'epub' : 'pdf', f.name, 'zh')} onOpenSource={onOpenSource} />
        <main className="reader" id="reader">
          {!opened && <div className="empty">从左侧打开一个示例文件，或导入你自己的 EPUB / PDF。选中正文后，菜单里可以 提问、摘要、翻译、概念抽取，也可以 高亮、下划线、记笔记。</div>}
          {opened && <ReaderToolbar api={isPdf ? null : readerApi} isPdf={!!isPdf} fontSize={fontSize} pdfScale={pdfScale} flow={flow} loc={loc}
            onFont={d => { const f = fontSize + d; setFontSize(f); apiRef.current?.setFontSize(f) }}
            onPdfScale={f => setPdfScale(s => Math.max(0.6, Math.min(3, s * f)))}
            onFlow={f => { setFlow(f); apiRef.current?.setFlow(f) }} />}
          {opened && !isPdf && <EpubReader file={opened.file} annotations={annotations} onSelect={s => { (window as any).__lastSel = s; setSel(s); setMenuVisible(true); refresh() }}
            onRelocate={setLoc} onAnnotationClick={cfi => { const a = annotations.find(x => x.cfi === cfi); if (a) onGoToAnnotation(a) }} onReady={onReady} />}
          {opened && isPdf && <PdfReader file={opened.file} onSelect={s => { setSel(s); setMenuVisible(true); refresh() }} onReady={api => { const merged = { ...(apiRef.current ?? ({} as ReaderApi)), setPdfScale: (s: number) => api.setPdfScale(s) } as ReaderApi; apiRef.current = merged; setReaderApi(merged) }} />}
        </main>
        <AiPanel source={opened?.source ?? null} sel={sel} pending={pending} annotations={annotations} activeAnnotationId={activeAnno} noteDraft={noteDraft}
          onSaveNote={onSaveNote} onUpdateNote={async (id, text) => { const { updateAnnotationNote } = await import('./store/db'); await updateAnnotationNote(id, text); setAnnotations(a => a.map(x => x.id === id ? { ...x, note: text } : x)) }}
          onDeleteAnnotation={onDeleteAnnotation} onGoToAnnotation={onGoToAnnotation} />
      </div>
      {menuVisible && <SelectionMenu sel={sel} onAction={onAction} onClose={() => setMenuVisible(false)} />}
    </div>
  )
}
