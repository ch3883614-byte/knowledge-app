// PDF 阅读器：pdf.js 渲染 + 文本层（支持选中）。同时暴露文本抽取结果供日文竖排专项验证。
import { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import type { SelectionInfo } from '../types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
// pdf_viewer.mjs 在导入时读取 globalThis.pdfjsLib
;(globalThis as any).pdfjsLib = pdfjs
const viewerPromise = import('pdfjs-dist/web/pdf_viewer.mjs')

interface Props {
  file: File
  onSelect: (sel: SelectionInfo) => void
  onReady: (api: { setPdfScale: (s: number) => void; getPdfScale: () => number }) => void
  maxPages?: number
}

export default function PdfReader({ file, onSelect, onReady, maxPages = 20 }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cbRef = useRef(onSelect)
  cbRef.current = onSelect
  const [scale, setScale] = useState(1.4)
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  useEffect(() => { readyRef.current({ setPdfScale: (s: number) => setScale(Math.max(0.6, Math.min(3, s))), getPdfScale: () => scale }) }, [scale])

  useEffect(() => {
    let cancelled = false
    const host = hostRef.current!
    host.innerHTML = ''
    const docRef: { current: any } = { current: null }

    ;(async () => {
      const { TextLayerBuilder } = await viewerPromise
      const buf = await file.arrayBuffer()
      const pdf = await pdfjs.getDocument({ data: buf, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/' }).promise
      docRef.current = pdf
      if (cancelled) return
      // 供测试：读取某页文本项（含坐标），用于判断竖排文字的抽取顺序
      window.__pdfTextItems = async (pageNo: number) => {
        const page = await pdf.getPage(pageNo)
        const tc = await page.getTextContent()
        return tc.items.map((it: any) => ({ str: it.str, transform: it.transform }))
      }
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
        canvas.width = viewport.width * devicePixelRatio
        canvas.height = viewport.height * devicePixelRatio
        canvas.style.width = '100%'
        canvas.style.height = '100%'
        pageEl.appendChild(canvas)
        host.appendChild(pageEl)
        await page.render({ canvas, viewport } as any).promise
        // 文本层：由 pdf_viewer 的 TextLayerBuilder 生成，支持真实选中
        const tl = new TextLayerBuilder({ pdfPage: page })
        tl.div.className = 'textLayer'
        tl.div.dataset.page = String(i)
        // 文本层的字号按这两个变量换算；不设置会导致选区与正文错位
        tl.div.style.setProperty('--scale-factor', String(viewport.scale))
        tl.div.style.setProperty('--total-scale-factor', String(viewport.scale))
        pageEl.appendChild(tl.div)
        await tl.render({ viewport, images: null } as any)
      }
      if (!cancelled) window.__pdfReady = true
    })().catch(err => console.error('打开 PDF 失败', err))

    const onUp = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) return
      const text = sel.toString().replace(/\s+/g, ' ').trim()
      if (!text || text.length < 2) return
      const node = sel.anchorNode
      const pageEl = node?.parentElement?.closest('.pdfPage') as HTMLElement | null
      const pageNo = pageEl?.dataset.page ?? '1'
      const rect = sel.getRangeAt(0).getBoundingClientRect()
      cbRef.current({ text, anchor: { anchor_type: 'page', value: `page:${pageNo}` }, menuX: rect.right, menuY: rect.bottom + 8 })
    }
    host.addEventListener('pointerup', onUp)
    return () => { cancelled = true; host.removeEventListener('pointerup', onUp); window.__pdfTextItems = undefined; (window as any).__pdfReady = false }
  }, [file, scale]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="reader-host pdf-host" ref={hostRef} />
}
