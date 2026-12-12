// EPUB 阅读器：foliate-js 的 <foliate-view>。
// 职责：打开文件、滚动/翻页、目录、字号、选中文字生成 CFI 锚点、高亮/下划线标注的绘制与点击。
import { useEffect, useRef } from 'react'
import { Overlayer } from 'foliate-js/overlayer.js'
import '../../node_modules/foliate-js/view.js'
import type { AnnotationRecord, LocationInfo, ReaderApi, SelectionInfo, SelectionContext } from '../types'
import { classifySelection, sentenceAround, cleanWs, capText } from './selectionCtx'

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
  translation?: { on: boolean; target: string } // 整页对照翻译开关与目标语言
  translations?: Record<string, string> // 已缓存译文：key → 译文
  onNeedTranslation?: (items: TrItem[], force?: boolean) => void
  onTrContext?: (info: { x: number; y: number; locate: () => void; retranslate: () => void }) => void // 译文行右键菜单
  onSampleText?: (text: string) => void // 正文样本（累计几章）：App 用来判断这本书是不是外文书
  onDocPointer?: () => void // 在正文里按下鼠标：App 借此收起译文右键菜单等浮层（iframe 里的点击到不了外层文档）
}
export interface TrItem { href: string; key: string; text: string }
const trRef = { current: { on: false, target: '中文', cache: {} as Record<string, string>, need: undefined as undefined | ((items: TrItem[], force?: boolean) => void), refresh: () => {} } }
const BLOCK_SEL = 'p, li, blockquote, h1, h2, h3, h4, dt, dd'
const hashText = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0; return h.toString(36) }
/** 文档内可翻译的段落（最内层块，文本 ≥ 2 字） */
const blocksOf = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>(BLOCK_SEL)).filter(el => !el.querySelector(BLOCK_SEL) && (el.textContent || '').trim().length >= 2)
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
  .ks-tr { margin: 2px 0 12px; padding-left: 10px; border-left: 2px solid #E3E7ED; color: #6B7280; font-size: 0.9em !important; line-height: 1.75 !important; }
  .ks-tr.pending { opacity: .55; font-style: italic; cursor: pointer; }
  .ks-tr { cursor: default; }
  .ks-tr.err { color: #B45309; }
`

export default function EpubReader({ file, annotations, initialCfi, onSelect, onRelocate, onAnnotationClick, onReady, theme, translation, translations, onNeedTranslation, onTrContext, onSampleText, onDocPointer }: Props) {
  const applyThemeRef = useRef<(t: ThemeSpec) => void>(() => {})
  useEffect(() => { themeRef.current = theme ?? { bg: '#FFFFFF' }; applyThemeRef.current(themeRef.current) }, [theme])
  // 对照翻译：开关 / 缓存变化时刷新所有已加载章节
  useEffect(() => {
    trRef.current.on = !!translation?.on; trRef.current.target = translation?.target ?? '中文'
    trRef.current.cache = translations ?? {}; trRef.current.need = onNeedTranslation
    const t = setTimeout(() => trRef.current.refresh(), 50)
    return () => clearTimeout(t)
  }, [translation?.on, translation?.target, translations, onNeedTranslation])
  const hostRef = useRef<HTMLDivElement>(null)
  const cbRef = useRef({ onSelect, onRelocate, onAnnotationClick, onTrContext, onSampleText, onDocPointer })
  cbRef.current = { onSelect, onRelocate, onAnnotationClick, onTrContext, onSampleText, onDocPointer }
  const sampleRef = useRef<string[]>([]) // 已取过样本的章节正文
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
      // foliate：size = 可见高度，viewSize = 本章内容总高，start = 已滚过的距离
      const atBottom = r.start + r.size >= r.viewSize - 4
      const atTop = r.start <= 4
      if (!(e.deltaY > 0 && atBottom) && !(e.deltaY < 0 && atTop)) return // 还在本章内部：交给浏览器正常滚动
      e.preventDefault()
      if (Date.now() - lastTurn < 400) return // 短章节连续滚动时稍作节流
      lastTurn = Date.now()
      // 章节比窗口短时 foliate 自带的翻页函数会原地不动，改为直接切到下一章 / 上一章
      if (e.deltaY > 0) { if (r.atEnd) view.goRight?.(); else r.nextSection?.() }
      else { if (r.atStart) view.goLeft?.(); else r.prevSection?.() }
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

    const hrefOf = (index: number) => { try { return String(view.renderer?.getSrc?.(index) ?? index) } catch { return String(index) } }
    // 整页对照翻译：为每个段落注入 / 更新 / 移除译文行；未缓存的段落进入待译列表
    const renderTranslations = (doc: Document, index: number) => {
      const st = trRef.current; const href = hrefOf(index)
      const pend: TrItem[] = []
      for (const el of blocksOf(doc)) {
        const text = (el.textContent || '').trim()
        const key = `${href}|${hashText(text)}`
        let line = el.nextElementSibling as HTMLElement | null
        if (line && !line.classList.contains('ks-tr')) line = null
        if (!st.on) { line?.remove(); continue }
        if (!line) { line = doc.createElement('div'); line.className = 'ks-tr'; el.after(line) }
        const dst = st.cache[key]
        line.dataset.key = key; line.removeAttribute('title')
        if (dst && dst !== '__err__') { line.textContent = dst; line.className = 'ks-tr' }
        else if (dst === '__err__') { line.textContent = '翻译失败，右键可重译'; line.className = 'ks-tr err' }
        else { line.textContent = '译…'; line.className = 'ks-tr pending'; pend.push({ href, key, text }) }
      }
      ;(doc as any).__ksPending = pend
    }
    const requestVisible = (doc: Document) => {
      const st = trRef.current; if (!st.on || !st.need) return
      const pend: TrItem[] = ((doc as any).__ksPending ?? []) as TrItem[]
      const inflight = ((doc as any).__ksInflight ??= new Set<string>()) as Set<string>
      const vh = doc.defaultView?.innerHeight || 800
      const items: TrItem[] = []
      for (const it of pend) {
        if (inflight.has(it.key)) continue
        const el = Array.from(doc.querySelectorAll<HTMLElement>('.ks-tr')).find(x => x.dataset.key === it.key)
        const r = el?.getBoundingClientRect(); if (!r) continue
        if (r.top < vh * 2.2 && r.bottom > -vh) { inflight.add(it.key); items.push(it) }
      }
      if (items.length) st.need(items)
    }
    const applyTranslationsAll = () => { for (const c of view.renderer?.getContents?.() ?? []) renderTranslations(c.doc, c.index); requestAll() }
    const requestAll = () => { for (const c of view.renderer?.getContents?.() ?? []) requestVisible(c.doc) }
    trRef.current.refresh = applyTranslationsAll
    // 译文行右键：定位原文 / 重新翻译（不再用悬停提示，避免挡视线）
    const onTrContext = (e: Event, index: number) => {
      const t = e.target as HTMLElement; if (!t.classList?.contains('ks-tr')) return
      e.preventDefault()
      const doc = t.ownerDocument
      const srcEl = t.previousElementSibling as HTMLElement | null
      const text = (srcEl?.textContent || '').trim(); if (!srcEl || !text) return
      const href = hrefOf(index); const key = `${href}|${hashText(text)}`
      const r = t.getBoundingClientRect()
      const iframe = host.querySelector('iframe') as HTMLIFrameElement | null
      let x = r.left, y = r.bottom + 4
      if (iframe) { const ir = iframe.getBoundingClientRect(); x = ir.left + r.left * ir.width / (doc.defaultView?.innerWidth || ir.width); y = ir.top + r.bottom * ir.height / (doc.defaultView?.innerHeight || ir.height) + 4 }
      cbRef.current.onTrContext?.({ x, y, locate: () => srcEl.scrollIntoView({ block: 'center', behavior: 'smooth' }), retranslate: () => trRef.current.need?.([{ href, key, text }], true) })
    }

    /** 选中内容的语境：所在句 / 所在段 / 上下段。在译文中选中时，段落取译文；邻段优先用已译内容，未译的给原文 */
    const selectionCtx = (doc: Document, range: Range): SelectionContext => {
      try {
        const startEl = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer) as HTMLElement | null
        if (!startEl) return {}
        const blocks = blocksOf(doc)
        const trLine = startEl.closest('.ks-tr') as HTMLElement | null
        let scope: HTMLElement | null = trLine
        if (!scope) { let e: HTMLElement | null = startEl; while (e && !blocks.includes(e)) e = e.parentElement; scope = e }
        if (!scope) return {}
        const whole = doc.createRange(); whole.selectNodeContents(scope)
        const full = whole.toString()
        if (!full.trim()) return {}
        const pre = doc.createRange(); pre.selectNodeContents(scope); pre.setEnd(range.startContainer, range.startOffset)
        const post = doc.createRange(); post.selectNodeContents(scope); post.setEnd(range.endContainer, range.endOffset)
        const s = Math.min(full.length, pre.toString().length), e = Math.min(full.length, post.toString().length)
        const kind = classifySelection(range.toString(), full)
        const lo = Math.max(0, s - 700), hi = Math.min(full.length, e + 700)
        const ctx: SelectionContext = {
          kind,
          sentence: capText(sentenceAround(full, s, e, 0, full.length), 600),
          paragraph: capText(cleanWs(full.length > 1600 ? full.slice(lo, hi) : full), 1500), // 超长的块只取选区附近
        }
        if (kind === 'paragraph') {
          const i = blocks.indexOf((trLine ? trLine.previousElementSibling : scope) as HTMLElement)
          const trOf = (el: HTMLElement) => { const line = el.nextElementSibling as HTMLElement | null; return line && line.classList.contains('ks-tr') && !line.classList.contains('pending') && !line.classList.contains('err') && line.textContent ? line.textContent : null }
          const textOf = (el: HTMLElement | null | undefined) => !el ? '' : (trLine ? trOf(el) : null) ?? (trLine ? '（原文）' : '') + cleanWs(el.textContent || '')
          if (i > 0 && blocks[i - 1]) ctx.prevPara = capText(textOf(blocks[i - 1]), 800, 'end')
          else if (lo > 40) ctx.prevPara = capText(cleanWs(full.slice(Math.max(0, lo - 800), lo)), 800, 'end') // 没有相邻块（如整章一个大容器）：取前一个窗口
          if (i >= 0 && blocks[i + 1]) ctx.nextPara = capText(textOf(blocks[i + 1]), 800)
          else if (hi < full.length - 40) ctx.nextPara = capText(cleanWs(full.slice(hi, Math.min(full.length, hi + 800))), 800)
        }
        return ctx
      } catch { return {} }
    }

    const attachDoc = (doc: Document, index: number) => {
      doc.addEventListener('pointerdown', () => cbRef.current.onDocPointer?.()) // 正文里按下鼠标 = 点了菜单以外的地方
      doc.addEventListener('keydown', e => { if (e.key === 'Escape') cbRef.current.onDocPointer?.() }) // 焦点在正文里时按 Esc，同样收起外层菜单
      const report = cbRef.current.onSampleText // 绑定这本书的回调（算完时书可能已经换了）
      setTimeout(() => { // 章节排版稳定后取正文样本（最多 4 章，每章 4000 字），供 App 判断书的语言
        const t = (doc.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 4000)
        if (t.length < 60 || sampleRef.current.includes(t) || sampleRef.current.length >= 4) return
        sampleRef.current.push(t); report?.(sampleRef.current.join(' '))
      }, 500)
      if (!doc || (doc as any).__ksHooked) return
      ;(doc as any).__ksHooked = true
      ;(doc as any).__ksIndex = index
      doc.addEventListener('contextmenu', e => onTrContext(e, index))
      let trTimer: ReturnType<typeof setTimeout> | null = null
      doc.addEventListener('scroll', () => { if (!trRef.current.on) return; if (trTimer) return; trTimer = setTimeout(() => { trTimer = null; requestVisible(doc) }, 350) })
      setTimeout(() => { renderTranslations(doc, index); requestVisible(doc) }, 60)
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
        let cfi = '', translated = false
        try {
          const startEl = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer) as HTMLElement | null
          const trLine = startEl?.closest?.('.ks-tr') as HTMLElement | null
          if (trLine) { // 译文视为正文：锚点 = 对应的原文段落
            translated = true
            const srcEl = trLine.previousElementSibling as HTMLElement | null
            if (srcEl) { const r = doc.createRange(); r.selectNodeContents(srcEl); cfi = view.getCFI(index, r) }
          }
          if (!cfi) cfi = view.getCFI(index, range)
        } catch (e) { console.warn('CFI 生成失败', e) }
        cbRef.current.onSelect({ text, anchor: { anchor_type: 'cfi', value: cfi }, menuX, menuY, translated, ctx: selectionCtx(doc, range) })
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
      if (trRef.current.on) setTimeout(requestAll, 120)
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

    // 关书时 foliate 内部有一个延迟 250ms 的滚动回调，会在已卸载的文档上报错（createTreeWalker of null）；这是无害的，拦截掉
    const guard = (e: ErrorEvent) => { if (typeof e.message === 'string' && e.message.includes('createTreeWalker')) e.preventDefault() }
    window.addEventListener('error', guard)
    return () => {
      cancelled = true
      document.removeEventListener('keydown', onKey)
      try { view.close?.() } catch { /* 渲染器可能尚未就绪 */ }
      view.remove()
      setTimeout(() => window.removeEventListener('error', guard), 1200)
    }
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps

  // 标注列表变化时：新加的画上（简单的全量对比由 App 负责，这里只画新增）
  useEffect(() => {
    // 由 App 通过 api.addAnnotation 调用；此处无需处理
  }, [annotations])

  return <div className="reader-host" ref={hostRef} />
}
