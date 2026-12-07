// EPUB 阅读器：foliate-js 的 <foliate-view>。负责打开文件、监听选区、生成 EPUB CFI 锚点。
import { useEffect, useRef } from 'react'
import '../../node_modules/foliate-js/view.js'
import type { SelectionInfo } from '../types'

interface Props {
  file: File
  onSelect: (sel: SelectionInfo) => void
  onRelocate?: (cfi: string) => void
  initialCfi?: string
}

export default function EpubReader({ file, onSelect, onRelocate, initialCfi }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<any>(null)
  const cbRef = useRef({ onSelect, onRelocate })
  cbRef.current = { onSelect, onRelocate }

  useEffect(() => {
    let cancelled = false
    const host = hostRef.current!
    const view = document.createElement('foliate-view') as any
    view.setAttribute('flow', 'paginated')
    host.appendChild(view)
    viewRef.current = view

    const attachDoc = (doc: Document, index: number) => {
      if (!doc || (doc as any).__ksHooked) return
      ;(doc as any).__ksHooked = true
      doc.addEventListener('pointerup', () => {
        const sel = doc.getSelection()
        if (!sel || sel.isCollapsed) return
        const text = sel.toString().trim()
        if (!text) return
        const range = sel.getRangeAt(0)
        const rect = range.getBoundingClientRect()
        const iframe = host.querySelector('iframe') as HTMLIFrameElement | null
        let menuX = rect.right, menuY = rect.bottom + 8
        if (iframe) {
          const ir = iframe.getBoundingClientRect()
          const sx = ir.width / (doc.defaultView?.innerWidth || ir.width || 1)
          const sy = ir.height / (doc.defaultView?.innerHeight || ir.height || 1)
          menuX = ir.left + rect.right * sx
          menuY = ir.top + rect.bottom * sy + 8
        }
        let cfi = ''
        try { cfi = view.getCFI(index, range) } catch (e) { console.warn('CFI 生成失败', e) }
        cbRef.current.onSelect({ text, anchor: { anchor_type: 'cfi', value: cfi }, menuX, menuY })
      })
    }

    view.addEventListener('relocate', (e: any) => {
      const cfi = e.detail?.cfi
      if (cfi) cbRef.current.onRelocate?.(cfi)
    })

    view.open(file).then(async () => {
      if (cancelled) return
      // 后续章节加载时挂钩
      view.renderer?.addEventListener('load', (e: any) => attachDoc(e.detail?.doc, e.detail?.index))
      // 初始定位（官方 demo 在 open 后调用 init / next 触发首屏显示）
      try { if (initialCfi) { await view.init({ lastLocation: initialCfi, showTextStart: false }) } else { await view.renderer.next() } } catch (e) { console.warn('初始定位失败', e) }
      // 当前章节
      const contents = view.renderer?.getContents?.() ?? []
      contents.forEach((c: any) => attachDoc(c.doc, c.index))
      if (initialCfi) { try { await view.goTo(initialCfi) } catch {} }
    }).catch((err: unknown) => console.error('打开 EPUB 失败', err))

    return () => { cancelled = true; view.remove(); viewRef.current = null }
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="reader-host" ref={hostRef} />
}
