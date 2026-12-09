// PDF 阅读器：pdf.js 渲染 + 文本层（支持选中）。
// - 高分屏：画布按 devicePixelRatio 放大并用 transform 缩放，文本层按 viewport 定位，两者对齐
// - 标注：以「页码 + 字符偏移范围」记录高亮/下划线，重开时按文本层重新套用
import { useEffect, useRef, useState, type MouseEvent } from 'react'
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
  onReady: (api: { getSelectionAnchor: () => SelectionInfo['anchor'] | null; applyAnnotations: (list: AnnotationRecord[]) => void; goLeft: () => void; goRight: () => void; goToPage: (n: number) => void; fitWidth?: () => number }) => void
  maxPages?: number
  translation?: { on: boolean; target: string } // 对照翻译开关（PDF：左原文右译文）
  translations?: Record<string, string>
  onNeedTranslation?: (items: Array<{ href: string; key: string; text: string }>, force?: boolean) => void
  onTrContext?: (info: { x: number; y: number; locate: () => void; retranslate: () => void }) => void // 译文段右键菜单
}
export interface PdfPara { href: string; key: string; text: string }
const isCJK = (ch: string) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch)
const joinTok = (a: string, b: string) => (!a || !b) ? (a + b) : ((isCJK(a[a.length - 1]) || isCJK(b[0])) ? '' : ' ')
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] }
const hashText = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0; return h.toString(36) }
type TItem = { str: string; x: number; y: number; a: number; b: number; w: number; h: number }
/** 把一页的文字块按行 / 列聚合成段落（横排：按 y 聚行、行距或短行分段；竖排：按 x 聚列、右到左、短列分段） */
export function itemsToParas(items: Array<{ str: string; transform: number[]; width?: number; height?: number }>, href: string): PdfPara[] {
  // 空格等空白块也保留：它们决定行宽（两端对齐的文本里空格是独立块，丢掉会把每行都判成"短行"）
  const raw: TItem[] = items.map(it => ({ str: it.str, x: it.transform[4], y: it.transform[5], a: it.transform[0], b: it.transform[1], w: it.width || 0, h: it.height || Math.abs(it.transform[3]) || 10 }))
  const its = raw.filter(it => it.str.trim())
  if (!its.length) return []
  const rotated = raw.some(it => Math.abs(it.b) > Math.abs(it.a)) // 字形旋转 90° 的竖排
  const cjkRatio = its.filter(i => isCJK(i.str.trim()[0] || '')).length / its.length
  const nx = new Set(its.map(i => Math.round(i.x))).size, ny = new Set(its.map(i => Math.round(i.y))).size
  // 竖排判定：字形旋转，或（大量单字 CJK、列数明显少于行数）
  const vertical = rotated || (cjkRatio > 0.5 && nx < ny * 0.6)
  const groups = new Map<number, TItem[]>()
  const unit = (vertical ? median(its.map(i => Math.abs(i.b) || i.h)) : median(its.map(i => i.h))) || 10
  for (const it of its) { const k = Math.round((vertical ? it.x : it.y) / (unit * 0.6)); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(it) }
  // 行宽需要把同一行的空白块也算进来
  const gaps = new Map<number, TItem[]>()
  if (!vertical) for (const it of raw) { if (it.str.trim()) continue; const k = Math.round(it.y / (unit * 0.6)); if (!gaps.has(k)) gaps.set(k, []); gaps.get(k)!.push(it) }
  const lines = [...groups.entries()].map(([k, l]) => [...l, ...(gaps.get(k) ?? [])]).sort((p, q) => q[0].y - p[0].y)
  const texts: string[] = []
  if (!vertical) {
    for (const l of lines) l.sort((p, q) => p.x - q.x)
    const left = (l: TItem[]) => Math.min(...l.map(i => i.x)), right = (l: TItem[]) => Math.max(...l.map(i => i.x + i.w))
    const rights = lines.map(right).sort((p, q) => p - q)
    const maxRight = rights[Math.floor(rights.length * 0.9)] ?? 1 // 九成位：避免页眉 / 页脚干扰
    const lefts = lines.map(left).sort((p, q) => p - q)
    const minX = lefts[Math.floor(lefts.length * 0.1)] ?? 0
    const widths = lines.map(l => right(l) - left(l)).filter(w => w > 0).sort((p, q) => p - q)
    const fullW = widths[Math.floor(widths.length * 0.6)] || 1
    let cur = '', prevY = NaN, prevRight = 0
    for (const l of lines) {
      let lineText = ''
      for (const i of l) { const t = i.str.trim(); if (!t) continue; lineText = lineText ? lineText + joinTok(lineText, t) + t : t }
      if (!lineText) continue
      const y = l[0].y, r = right(l), x0 = left(l)
      const gap = Number.isNaN(prevY) ? 0 : prevY - y
      const shortPrev = prevRight < maxRight - fullW * 0.35 // 上一行明显短：段尾
      const indentedNext = x0 > minX + unit * 0.8 && prevRight < maxRight - fullW * 0.12 // 本行缩进且上一行略短：新段
      if (cur && (gap > unit * 1.6 || shortPrev || indentedNext)) { texts.push(cur); cur = '' }
      cur = cur ? cur + joinTok(cur, lineText) + lineText : lineText
      prevY = y; prevRight = r
    }
    if (cur) texts.push(cur)
  } else {
    for (const l of lines) l.sort((p, q) => q.y - p.y) // 竖排：列内自上而下（PDF 的 y 向上）
    lines.sort((p, q) => q[0].x - p[0].x) // 右到左
    const colLen = (l: TItem[]) => (Math.max(...l.map(i => i.y)) - Math.min(...l.map(i => i.y))) || 1
    const maxL = Math.max(...lines.map(colLen)) || 1
    let cur = '', prevLen = 0
    for (const l of lines) {
      const colText = l.map(i => i.str.trim()).join('')
      if (cur && prevLen < maxL * 0.8) { texts.push(cur); cur = '' }
      cur += colText
      prevLen = colLen(l)
    }
    if (cur) texts.push(cur)
  }
  return texts.map(t => t.trim()).filter(t => t.length >= 2).map(t => ({ href, key: `${href}|${hashText(t)}`, text: t }))
}

export const PDF_HL_CLASS = 'ks-hl', PDF_UL_CLASS = 'ks-ul'

/** 把 "pdf:page:N:start-end" 解析为页码与偏移 */
export function parsePdfAnchor(cfi: string) {
  const m = /^pdf:page:(\d+):(\d+)-(\d+)$/.exec(cfi || '')
  return m ? { page: Number(m[1]), start: Number(m[2]), end: Number(m[3]) } : null
}

export default function PdfReader({ file, scale, annotations, initialPage = 1, onSelect, onPageChange, onReady, maxPages = 20, translation, translations, onNeedTranslation, onTrContext }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cbRef = useRef({ onSelect, onReady, onPageChange })
  cbRef.current = { onSelect, onReady, onPageChange }
  const annRef = useRef(annotations)
  annRef.current = annotations
  const totalRef = useRef(0)
  const pdfRef = useRef<any>(null)
  const [pageNo, setPageNo] = useState(initialPage)
  const [paras, setParas] = useState<Record<number, PdfPara[]>>({})
  const trRef = useRef({ on: false, cache: {} as Record<string, string>, need: undefined as undefined | ((items: PdfPara[], force?: boolean) => void) })
  trRef.current = { on: !!translation?.on, cache: translations ?? {}, need: onNeedTranslation }
  const parasRef = useRef(paras); parasRef.current = paras
  const [trTick, setTrTick] = useState(0) // PDF 加载完成后若开关已开，补一次提取
  const [trW, setTrW] = useState(() => Number(localStorage.getItem('ks.pdfTrW')) || 44) // 译文栏宽度（%）
  const wrapRef = useRef<HTMLDivElement>(null)
  const page1WRef = useRef(0) // 第 1 页在 scale=1 时的宽度
  const [dragging, setDragging] = useState(false)
  // 当前页（及下一页）的段落提取与按需翻译
  useEffect(() => {
    if (!translation?.on) return
    let alive = true
    const run = async () => {
      const pdf = pdfRef.current; if (!pdf) return
      for (const n of [pageNo, pageNo + 1]) {
        if (n > totalRef.current || parasRef.current[n]) continue
        try { const page = await pdf.getPage(n); const tc = await page.getTextContent(); const ps = itemsToParas(tc.items, `pdf:page:${n}`); if (alive && ps.length) setParas(prev => ({ ...prev, [n]: ps })) } catch { /* 忽略 */ }
      }
      setTimeout(() => { const list = parasRef.current[pageNo] ?? []; const todo = list.filter(p => !trRef.current.cache[p.key]); if (todo.length) trRef.current.need?.(todo) }, 120)
    }
    run()
    return () => { alive = false }
  }, [translation?.on, pageNo, trTick]) // eslint-disable-line react-hooks/exhaustive-deps
  // 段落提取完成 / 缓存更新后，补请求当前页仍未译的段落
  useEffect(() => { if (!translation?.on) return; const list = paras[pageNo] ?? []; const todo = list.filter(p => !trRef.current.cache[p.key]); if (todo.length) trRef.current.need?.(todo) }, [paras, translations]) // eslint-disable-line react-hooks/exhaustive-deps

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
      pdfRef.current = pdf
      window.__pdfTextItems = async (pageNo: number) => {
        const page = await pdf.getPage(pageNo)
        const tc = await page.getTextContent()
        return tc.items.map((it: any) => ({ str: it.str, transform: it.transform }))
      }
      const dpr = window.devicePixelRatio || 1
      const n = Math.min(pdf.numPages, maxPages)
      // 让页面宽度正好填满左侧原文栏（打开对照翻译时由 App 调用）
      const fitWidth = () => {
        if (!page1WRef.current || !hostRef.current) return 0
        const s = (hostRef.current.clientWidth - 48) / page1WRef.current
        return Math.round(Math.max(0.4, Math.min(4, s)) * 100) / 100
      }
      for (let i = 1; i <= n && !cancelled; i++) {
        const page = await pdf.getPage(i)
        const viewport = page.getViewport({ scale })
        if (i === 1) page1WRef.current = viewport.width / scale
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
        if (cancelled) break // 切换文件时中止，避免 pdf.js 在已销毁的文档上建文本层
        const tl = new TextLayerBuilder({ pdfPage: page })
        tl.div.className = 'textLayer'
        tl.div.dataset.page = String(i)
        tl.div.style.setProperty('--scale-factor', String(viewport.scale))
        tl.div.style.setProperty('--total-scale-factor', String(viewport.scale))
        pageEl.appendChild(tl.div)
        try { await tl.render({ viewport, images: null } as any) } catch { if (!cancelled) console.warn('文本层渲染失败', i) }
        if (cancelled) break
      }
      if (cancelled) return
      applyAnnotations(annRef.current)
      totalRef.current = n
      if (initialPage > 1) { const el = pageEls()[Math.min(n, initialPage) - 1]; if (el) host.scrollTop = Math.max(0, el.offsetTop - 24) }
      cbRef.current.onPageChange?.(currentPage(), n)
      cbRef.current.onReady({ getSelectionAnchor, applyAnnotations, goLeft: prev, goRight: next, goToPage, fitWidth })
      window.__pdfReady = true
      ;(window as any).__itemsToParas = itemsToParas
      if (trRef.current.on) setTrTick(t => t + 1)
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
    const onScroll = () => { const c = currentPage(); cbRef.current.onPageChange?.(c, totalRef.current); setPageNo(c) }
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

  const list = paras[pageNo] ?? []
  // 在该页文本层里找到段落原文的字符偏移（去掉空白后匹配）
  const findOffsets = (page: number, text: string) => {
    try {
      const spans = [...hostRef.current!.querySelectorAll(`.textLayer[data-page="${page}"] span`)] as HTMLElement[]
      let full = '', norm = ''; const map: number[] = []
      for (const s of spans) { const t = s.textContent || ''; full += t; for (let i = 0; i < t.length; i++) { if (!/\s/.test(t[i])) { norm += t[i]; map.push(full.length - t.length + i) } } }
      const needle = text.replace(/\s+/g, '')
      const k = norm.indexOf(needle.slice(0, 40))
      if (k >= 0) return { start: map[k], end: map[Math.min(map.length - 1, k + needle.length - 1)] + 1, spans }
    } catch { /* 用页级锚点兜底 */ }
    return { start: 0, end: 1, spans: [] as HTMLElement[] }
  }
  // 译文视为正文：在右栏选中译文 → 菜单照常弹出；锚点落在该段原文在页面文本层中的位置
  const onTrUp = (e: MouseEvent) => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const text = sel.toString().replace(/\s+/g, ' ').trim()
    if (!text || text.length < 2) return
    const pane = e.currentTarget as HTMLElement
    const ptr = (sel.getRangeAt(0).startContainer.parentElement?.closest('.ptr') as HTMLElement | null) ?? pane.querySelector('.ptr:hover')
    const page = Number(ptr?.dataset.page || pageNo)
    const { start, end } = findOffsets(page, ptr?.dataset.text || text)
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    cbRef.current.onSelect({ text, anchor: { anchor_type: 'page', value: `pdf:page:${page}:${start}-${end}` }, menuX: rect.right, menuY: rect.bottom + 8, translated: true })
  }
  // 译文段右键：定位原文（滚到该段并闪烁）/ 重新翻译
  const onPtrContext = (e: MouseEvent<HTMLDivElement>, p: PdfPara) => {
    e.preventDefault()
    const page = Number(p.href.split(':')[2]) || pageNo
    onTrContext?.({ x: e.clientX, y: e.clientY,
      locate: () => {
        const { start, end, spans } = findOffsets(page, p.text)
        let pos = 0; const hit: HTMLElement[] = []
        for (const s of spans) { const len = (s.textContent || '').length; if (pos < end && pos + len > start) hit.push(s); pos += len }
        const target = hit[0] ?? hostRef.current!.querySelector(`.pdfPage[data-page="${page}"]`) as HTMLElement | null
        target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        hit.forEach(s => s.classList.add('ks-flash')); setTimeout(() => hit.forEach(s => s.classList.remove('ks-flash')), 1600)
      },
      retranslate: () => trRef.current.need?.([p], true) })
  }
  const onSplit = (clientX: number) => {
    const r = wrapRef.current?.getBoundingClientRect(); if (!r) return
    const pct = Math.round(Math.max(22, Math.min(72, (r.right - clientX) / r.width * 100)))
    setTrW(pct); localStorage.setItem('ks.pdfTrW', String(pct))
  }
  return (
    <div className={'pdfWrap' + (translation?.on ? ' withTr' : '') + (dragging ? ' dragging' : '')} id="pdfWrap" ref={wrapRef}>
      <div className="reader-host pdf-host" ref={hostRef} />
      {translation?.on && (<>
        <div className="splitter" id="pdfTrSplit" data-split="right"
          onPointerDown={e => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDragging(true) }}
          onPointerMove={e => { if (dragging) onSplit(e.clientX) }}
          onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)} />
        <div className="pdfTr" id="pdfTr" style={{ width: `${trW}%` }} onPointerUp={onTrUp}>
          <div className="pdfTrHead"><b>第 {pageNo} 页 · 译文</b><span className="muted">{list.length ? `${list.length} 段 · 右键可定位原文 / 重译` : '正在提取文字…'}</span></div>
          {list.map(p => {
            const dst = trRef.current.cache[p.key]
            return <div key={p.key} className={'ptr ' + (!dst ? 'pending' : dst === '__err__' ? 'err' : '')} data-ptr data-page={p.href.split(':')[2]} data-text={p.text}
              onContextMenu={e => onPtrContext(e, p)}>
              {dst && dst !== '__err__' ? dst : dst === '__err__' ? '翻译失败，右键可重译' : '译…'}
            </div>
          })}
        </div>
      </>)}
    </div>
  )
}
