import { useEffect, useState } from 'react'
import EpubReader from './reader/EpubReader'
import PdfReader from './reader/PdfReader'
import SelectionMenu from './ui/SelectionMenu'
import AiPanel from './ui/AiPanel'
import Sidebar from './ui/Sidebar'
import { addSource, counts, listQA, getDb } from './store/db'
import type { SelectionInfo, Source, SourceType } from './types'
import './styles.css'

interface Opened { file: File; source: Source }

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [opened, setOpened] = useState<Opened | null>(null)
  const [sel, setSel] = useState<SelectionInfo | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [dbCounts, setDbCounts] = useState<Record<string, number>>({})
  const [pending, setPending] = useState<{ action: 'ask' | 'summary' | 'translate' | 'graph'; nonce: number } | null>(null)

  const refresh = async () => setDbCounts(await counts())
  useEffect(() => {
    getDb().then(async () => {
      window.__db = { counts, listQA }
      refresh()
    })
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.selmenu')) setMenuVisible(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const openFile = async (file: File, type: SourceType, title: string, language: string) => {
    const src = await addSource({ type, title, language, file_path: null })
    setSources(s => [...s, src])
    setOpened({ file, source: src })
    setSel(null)
    refresh()
  }

  const onSample = async (name: string, label: string, type: SourceType) => {
    const res = await fetch(`/samples/${name}`)
    const blob = await res.blob()
    await openFile(new File([blob], name, { type: blob.type }), type, label, name.includes('jp') ? 'ja' : 'zh')
  }

  const onAction = (action: 'ask' | 'summary' | 'translate' | 'graph', _s: SelectionInfo) => {
    setPending({ action, nonce: Date.now() })
  }

  return (
    <div className="app-root">
      <header className="topbar">
        <span className="brand">个人知识系统</span>
        <span className="tag">阶段 0 骨架</span>
        <nav className="stats">
          {Object.entries(dbCounts).map(([k, v]) => <span key={k}>{k === 'sources' ? '来源' : k === 'anchors' ? '锚点' : k === 'qa' ? '问答' : k === 'extractions' ? '抽取' : 'AI 调用'} {v}</span>)}
        </nav>
      </header>
      <div className="app">
        <Sidebar sources={sources} currentId={opened?.source.id ?? null} onOpenSample={onSample}
          onOpenFile={f => openFile(f, f.name.toLowerCase().endsWith('.epub') ? 'epub' : 'pdf', f.name, 'zh')} />
        <main className="reader" id="reader">
          {!opened && <div className="empty">从左侧打开一个示例文件开始。选中正文后，在弹出菜单中选择 提问 / 摘要 / 翻译 / 概念抽取。</div>}
          {opened && opened.source.type === 'epub' && <EpubReader file={opened.file} onSelect={s => { setSel(s); setMenuVisible(true); refresh() }} />}
          {opened && opened.source.type === 'pdf' && <PdfReader file={opened.file} onSelect={s => { setSel(s); setMenuVisible(true); refresh() }} />}
        </main>
        <AiPanel source={opened?.source ?? null} sel={sel} pending={pending} />
      </div>
      {menuVisible && <SelectionMenu sel={sel} onAction={onAction} onClose={() => setMenuVisible(false)} />}
    </div>
  )
}
