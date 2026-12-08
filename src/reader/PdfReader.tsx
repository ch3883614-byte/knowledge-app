// PDF 阅读器：pdf.js 渲染 + 文本层（支持选中）。
// - 高分屏：画布按 devicePixelRatio 放大并用 transform 缩放，文本层按 viewport 定位，两者对齐
// - 标注：以「页码 + 字符偏移范围」记录高亮/下划线，重开时按文本层重新套用
import { useEffect, useRef } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import type { AnnotationRecord, SelectionInfo } from '../types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
;(globalThis as any).pdfjsLib = pdfjs
const viewerPromise = import('pdfjs-dist/web/pdf_viewer.mjs')

interface Props {
  file: File
  scale: number
  annotations: AnnotationRecord[]
  initialPage?: number
  onSelect: (sel: SelectionInfo) => void
  onPageChange?: (current: number, total: number) => void
  onReady: (api: { getSelectionAnchor: () => SelectionInfo['anchor'] | null; applyAnnotations: (list: AnnotationRecord[]) => void; goLeft: () => void; goRight: () => void; goToPage: (n: number) => void }) => void
  maxPages?: number
}

export const PDF_HL_CLASS = 'ks-hl', PDF_UL_CLASS = 'ks-ul'

/** 把 "pdf:page:N:start-end" 解析为页码与偏移 */
export function parsePdfAnchor(cfi: string) {
  const m = /^pdf:page:(\d+):(\d+)-(\d+)$/.exec(cfi || '')
  return m ? { page: Number(m[1]), start: Number(m[2]), end: Number(m[3]) } : null
}

export default function PdfReader({ file, scale, annotations, initialPage = 1, onSelect, onPageChange, onReady, maxPages = 20 }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cbRef = useRef({ onSelect, onReady, onPageChange })
  cbRef.current = { onSelect, onReady, onPageChange }
  const annRef = useRef(annotations)
  annRef.current = annotations
  const totalRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const host = hostRef.current!
    host.innerHTML = ''

    const pageEls = () => [...host.querySelectorAll('.pdfPage')] as HTMLElement[]
    const currentPage = () => {
      const els = pageEls(); if (!els.length) return 1
      const top = host.scrollTop + 40
      let cur = 1
      els.forEach((el, i) => { if (el.offsetTop <= top) cur = i + 1 })
      return cur
    }
    const goToPage = (n: number) => {
      const els = pageEls(); const el = els[Math.max(0, Math.min(els.length - 1, n - 1))]
      if (el) host.scrollTo({ top: Math.max(0, el.offsetTop - 24), behavior: 'smooth' })
    }
    const next = () => goToPage(currentPage() + 1), prev = () => goToPage(currentPage() - 1)

    const clearMarks = () => host.querySelectorAll(`.${PDF_HL_CLASS}, .${PDF_UL_CLASS}`).forEach(el => el.classList.remove(PDF_HL_CLASS, PDF_UL_CLASS))

    const applyAnnotations = (list: AnnotationRecord[]) => {
      clearMarks()
      for (const a of list) {
        const p = parsePdfAnchor(a.cfi)
        if (!p) continue
        const pageEl = host.querySelector(`.pdfPage[data-page="${p.page}"]`)
        const spans = pageEl ? [...pageEl.querySelectorAll('.textLayer span')] : []
        let pos = 0
        const cls = a.style === 'underline' ? PDF_UL_CLASS : PDF_HL_CLASS
        for (const s of spans as HTMLElement[]) {
          const len = (s.textContent || '').length
          const sStart = pos, sEnd = pos + len
          if (sEnd > p.start && sStart < p.end && len > 0) s.classList.add(cls)
          pos = sEnd
        }
      }
    }

    // 根据当前选区计算「页码 + 偏移范围」：起点与终点都按文本层真实字符偏移计算（含空白），避免只亮一半
    const offsetIn = (n: Node | null, off: number) => {
      const el = (n?.nodeType === 3 ? n.parentElement : (n as Element | null))?.closest('.textLayer span') as HTMLElement | null
      if (!el) return null
      const layer = el.closest('.textLayer')!
      const spans = [...layer.querySelectorAll('span')] as HTMLElement[]
      const idx = spans.indexOf(el)
      let base = spans.slice(0, idx).reduce((s, x) => s + (x.textContent || '').length, 0)
      if (n?.nodeType === 3 && n.parentElement === el) base += off
      else if (n === el) { for (let i = 0; i < Math.min(off, el.childNodes.length); i++) base += (el.childNodes[i].textContent || '').length }
      return { pageEl: el.closest('.pdfPage') as HTMLElement | null, pos: base }
    }
    const getSelectionAnchor = (): SelectionInfo['anchor'] | null => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) return null
      const a = offsetIn(sel.anchorNode, sel.anchorOffset), f = offsetIn(sel.focusNode, sel.focusOffset)
      if (a?.pageEl && f?.pageEl) {
        const pageNo = a.pageEl.dataset.page
        const total = [...a.pageEl.querySelectorAll('.textLayer span')].reduce((s, x) => s + (x.textContent || '').length, 0)
        const start = Math.min(a.pos, f.pos), end = a.pageEl === f.pageEl ? Math.max(a.pos, f.pos) : total
        return { anchor_type: 'page', value: `pdf:page:${pageNo}:${start}-${Math.max(start + 1, end)}` }
      }
      const node = sel.anchorNode as Node | null
      const span = node?.parentElement?.closest('.textLayer span') as HTMLElement | null
      const pageEl = node?.parentElement?.closest('.pdfPage') as HTMLElement | null
      if (!span || !pageEl) return null
      const spans = [...pageEl.querySelectorAll('.textLayer span')] as HTMLElement[]
      const base = spans.indexOf(span)
      if (base < 0) return null
      let start = spans.slice(0, base).reduce((n, s) => n + (s.textContent || '').length, 0)
      if (span.firstChild && sel.anchorNode === span.firstChild) start += sel.anchorOffset
      const len = sel.toString().length
      return { anchor_type: 'page', value: `pdf:page:${pageEl.dataset.page}:${start}-${start + Math.max(1, len)}` }
    }

    ;(async () => {
      const { TextLayerBuilder } = await viewerPromise
      const buf = await file.arrayBuffer()
      const pdf = await pdfjs.getDocument({ data: buf, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/' }).promise
      if (cancelled) return
      window.__pdfTextItems = async (pageNo: number) => {
        const page = await pdf.getPage(pageNo)
        const tc = await page.getTextContent()
        return tc.items.map((it: any) => ({ str: it.str, transform: it.transform }))
      }
      const dpr = window.devicePixelRatio || 1
      const n = Math.min(pdf.numPages, maxPages)
      for (let i = 1; i <= n && !cancelled; i++) {
        const page = await pdf.getPage(i)
        const viewport = page.getViewport({ scale })
        const pageEl = document.createElement('div')
        pageEl.className = 'pdfPage'
        pageEl.dataset.page = String(i)
        pageEl.style.width = `${viewport.width}px`
        pageEl.style.height = `${viewport.height}px`
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width * dpr)
        canvas.height = Math.floor(viewport.height * dpr)
        canvas.style.width = '100%'
        canvas.style.height = '100%'
        pageEl.appendChild(canvas)
        host.appendChild(pageEl)
        const ctx = canvas.getContext('2d')!
        await page.render({ canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined } as any).promise
        const tl = new TextLayerBuilder({ pdfPage: page })
        tl.div.className = 'textLayer'
        tl.div.dataset.page = String(i)
        tl.div.style.setProperty('--scale-factor', String(viewport.scale))
        tl.div.style.setProperty('--total-scale-factor', String(viewport.scale))
        pageEl.appendChild(tl.div)
        await tl.render({ viewport, images: null } as any)
      }
      if (cancelled) return
      applyAnnotations(annRef.current)
      totalRef.current = n
      if (initialPage > 1) { const el = pageEls()[Math.min(n, initialPage) - 1]; if (el) host.scrollTop = Math.max(0, el.offsetTop - 24) }
      cbRef.current.onPageChange?.(currentPage(), n)
      cbRef.current.onReady({ getSelectionAnchor, applyAnnotations, goLeft: prev, goRight: next, goToPage })
      window.__pdfReady = true
    })().catch(err => console.error('打开 PDF 失败', err))

    const onUp = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) return
      const text = sel.toString().replace(/\s+/g, ' ').trim()
      if (!text || text.length < 2) return
      const rect = sel.getRangeAt(0).getBoundingClientRect()
      const anchor = getSelectionAnchor() ?? { anchor_type: 'page' as const, value: 'page:1' }
      cbRef.current.onSelect({ text, anchor, menuX: rect.right, menuY: rect.bottom + 8 })
    }
    host.addEventListener('pointerup', onUp)
    const onScroll = () => { cbRef.current.onPageChange?.(currentPage(), totalRef.current) }
    host.addEventListener('scroll', onScroll)
    // 键盘翻页：方向键上下 / PageUp / PageDown / 空格
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'PageDown' || e.key === 'ArrowDown' || e.key === ' ') { if (e.key === ' ' && !(e.target === document.body)) return; e.preventDefault(); next() }
      if (e.key === 'PageUp' || e.key === 'ArrowUp') { e.preventDefault(); prev() }
    }
    document.addEventListener('keydown', onKey)
    return () => { cancelled = true; host.removeEventListener('pointerup', onUp); host.removeEventListener('scroll', onScroll); document.removeEventListener('keydown', onKey); window.__pdfTextItems = undefined; window.__pdfReady = false }
  }, [file, scale]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="reader-host pdf-host" ref={hostRef} />
}
