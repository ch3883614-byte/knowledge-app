// EPUB 阅读器：foliate-js 的 <foliate-view>。
// 职责：打开文件、滚动/翻页、目录、字号、选中文字生成 CFI 锚点、高亮/下划线标注的绘制与点击。
import { useEffect, useRef } from 'react'
import { Overlayer } from 'foliate-js/overlayer.js'
import '../../node_modules/foliate-js/view.js'
import type { AnnotationRecord, LocationInfo, ReaderApi, SelectionInfo } from '../types'

export const HIGHLIGHT_COLOR = '#FFE28A'
export const UNDERLINE_COLOR = '#D4875A'

interface Props {
  file: File
  annotations: AnnotationRecord[]
  initialCfi?: string | null
  onSelect: (sel: SelectionInfo) => void
  onRelocate?: (loc: LocationInfo) => void
  onAnnotationClick?: (cfi: string) => void
  onReady: (api: ReaderApi) => void
  theme?: { bg: string; fg?: string } // 阅读背景（设置页可选）
}
type ThemeSpec = { bg: string; fg?: string }
const themeRef: { current: ThemeSpec } = { current: { bg: '#FFFFFF' } }
const cssFor = (size: number, theme = themeRef.current) => `
  html { font-size: ${size}px !important; background: ${theme.bg} !important; }
  body { background: ${theme.bg} !important; }
  ${theme.fg ? `body, body * { color: ${theme.fg} !important; }` : ''}
  body, p, li, div, blockquote, dd, dt, td, th { font-size: ${size}px !important; line-height: 1.85 !important; }
  h1 { font-size: ${Math.round(size * 1.6)}px !important; } h2 { font-size: ${Math.round(size * 1.4)}px !important; }
  h3 { font-size: ${Math.round(size * 1.2)}px !important; } h4, h5, h6 { font-size: ${size}px !important; }
  body { color: #1A2029; }
  p { text-align: justify; }
  img, svg, video { max-width: 100% !important; height: auto !important; }
`

export default function EpubReader({ file, annotations, initialCfi, onSelect, onRelocate, onAnnotationClick, onReady, theme }: Props) {
  const applyThemeRef = useRef<(t: ThemeSpec) => void>(() => {})
  useEffect(() => { themeRef.current = theme ?? { bg: '#FFFFFF' }; applyThemeRef.current(themeRef.current) }, [theme])
  const hostRef = useRef<HTMLDivElement>(null)
  const cbRef = useRef({ onSelect, onRelocate, onAnnotationClick })
  cbRef.current = { onSelect, onRelocate, onAnnotationClick }
  const annRef = useRef(annotations)
  annRef.current = annotations

  useEffect(() => {
    let cancelled = false
    const host = hostRef.current!
    const view = document.createElement('foliate-view') as any
    view.setAttribute('flow', 'scrolled')
    host.appendChild(view)
    let fontSize = 17
    // 滚轮策略：翻页模式下滚轮翻页；滚动模式滚到底/顶后自动进入下一章/上一章
    let lastTurn = 0
    const wheelHandler = (e: WheelEvent) => {
      const r = view.renderer
      if (!r) return
      const paginated = r.getAttribute('flow') === 'paginated'
      if (paginated) { e.preventDefault(); if (Date.now() - lastTurn < 350) return; lastTurn = Date.now(); if (e.deltaY > 0 || e.deltaX > 0) view.goRight?.(); else view.goLeft?.(); return }
      if (Date.now() - lastTurn < 1200) return
      const atBottom = r.start + r.size >= r.viewSize - 4
      const atTop = r.start <= 4
      if (e.deltaY > 0 && atBottom) { lastTurn = Date.now(); view.goRight?.() }
      else if (e.deltaY < 0 && atTop) { lastTurn = Date.now(); view.goLeft?.() }
    }

    const drawAnnotation = (detail: any) => {
      const annotation = detail.annotation || {}
      const isUnderline = annotation.style === 'underline'
      const isOutline = annotation.style === 'outline'
      const color = annotation.color || (isUnderline || isOutline ? UNDERLINE_COLOR : HIGHLIGHT_COLOR)
      if (isUnderline) detail.draw(Overlayer.underline, { color })
      else if (isOutline) detail.draw(Overlayer.outline, { color })
      else detail.draw(Overlayer.highlight, { color })
    }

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
      // 滚轮：翻页模式下滚轮翻页；滚动模式滚到底/顶后自动进入下一章/上一章
      doc.addEventListener('wheel', wheelHandler, { passive: false })
    }
    // 鼠标在章节下方空白处（iframe 之外）时，滚轮事件只会到达外层，这里再挂一份
    view.addEventListener('wheel', wheelHandler, { passive: false })

    applyThemeRef.current = (t) => { themeRef.current = t; view.renderer?.setStyles?.(cssFor(fontSize, t)) }
    view.addEventListener('relocate', (e: any) => {
      const d = e.detail || {}
      cbRef.current.onRelocate?.({ cfi: d.cfi ?? '', fraction: d.fraction ?? 0, label: d.tocItem?.label ?? '' })
    })
    view.addEventListener('draw-annotation', (e: any) => drawAnnotation(e.detail))
    view.addEventListener('show-annotation', (e: any) => cbRef.current.onAnnotationClick?.(e.detail?.value))

    const api: ReaderApi = {
      goTo: async (href: string) => { await view.goTo(href) },
      setFontSize: (px: number) => {
        fontSize = Math.max(12, Math.min(32, px))
        view.renderer?.setStyles?.(cssFor(fontSize))
      },
      setFlow: (flow: 'scrolled' | 'paginated') => { view.renderer?.setAttribute('flow', flow) },
      setTheme: (t: { bg: string; fg?: string }) => { themeRef.current = t; view.renderer?.setStyles?.(cssFor(fontSize, t)) },
      goLeft: () => view.goLeft?.(),
      goRight: () => view.goRight?.(),
      toc: [],
      addAnnotation: (a: AnnotationRecord) => {
        view.addAnnotation({ value: a.cfi, style: a.style, color: a.color, id: a.id }).catch(() => {})
      },
      deleteAnnotation: (cfi: string) => { view.deleteAnnotation({ value: cfi }).catch(() => {}) },
      lastCfi: () => view.lastLocation?.cfi ?? '',
    }

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (view.renderer?.getAttribute('flow') !== 'paginated') return
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); view.goLeft?.() }
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); view.goRight?.() }
    }
    document.addEventListener('keydown', onKey)

    view.open(file).then(async () => {
      if (cancelled) return
      // 视图上的 flow 属性不会自动转发给渲染器，这里显式设定滚动模式
      view.renderer?.setAttribute('flow', 'scrolled')
      view.renderer?.setStyles?.(cssFor(fontSize))
      view.renderer?.addEventListener('load', (e: any) => attachDoc(e.detail?.doc, e.detail?.index))
      try { if (initialCfi) await view.init({ lastLocation: initialCfi, showTextStart: false }); else await view.renderer.next() } catch (e) { console.warn('初始定位失败', e) }
      const contents = view.renderer?.getContents?.() ?? []
      contents.forEach((c: any) => attachDoc(c.doc, c.index))
      // 目录（展开两级）
      const toc: ReaderApi['toc'] = []
      const walk = (items: any[], depth: number) => (items ?? []).forEach((it: any) => { toc.push({ label: it.label ?? it.href, href: it.href, depth }); if (it.subitems?.length) walk(it.subitems, depth + 1) })
      walk(view.book?.toc ?? [], 0)
      api.toc = toc
      onReady(api)
      // 恢复本书已有的标注
      for (const a of annRef.current) api.addAnnotation(a)
    }).catch((err: unknown) => console.error('打开 EPUB 失败', err))

    return () => {
      cancelled = true
      document.removeEventListener('keydown', onKey)
      try { view.close?.() } catch { /* 渲染器可能尚未就绪 */ }
      view.remove()
    }
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps

  // 标注列表变化时：新加的画上（简单的全量对比由 App 负责，这里只画新增）
  useEffect(() => {
    // 由 App 通过 api.addAnnotation 调用；此处无需处理
  }, [annotations])

  return <div className="reader-host" ref={hostRef} />
}
