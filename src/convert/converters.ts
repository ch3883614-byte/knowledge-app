// 把 TXT / Markdown / DOCX 在本地转成最简 EPUB，从而复用 EPUB 阅读器的全部能力（滚动、选中、高亮、笔记、收藏、CFI 定位、图谱、议题）。
// 转换全部在本机完成，不依赖网络。
import { zipSync, unzipSync, strFromU8 } from 'fflate'

export interface Chapter { title: string; html: string }
export interface ConvertedBook { title: string; chapters: Chapter[]; images: Record<string, Uint8Array> }
export const CONVERTIBLE = ['txt', 'md', 'markdown', 'docx', 'log']
export const SUPPORTED_EXTENSIONS = ['epub', 'pdf', 'txt', 'md', 'markdown', 'docx', 'log']

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/* ---------- 解码：UTF-8 → GBK → UTF-16 ---------- */
export function decodeText(bytes: Uint8Array): string {
  const tryDec = (label: string, fatal = true) => { try { return new TextDecoder(label, { fatal }).decode(bytes) } catch { return null } }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return tryDec('utf-16le', false) ?? ''
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return tryDec('utf-16be', false) ?? ''
  return tryDec('utf-8') ?? tryDec('gbk') ?? new TextDecoder().decode(bytes)
}

/* ---------- TXT / Markdown → 章节 ---------- */
const HEADING = /^\s*(第[一二三四五六七八九十百千0-9]+[章节卷回部篇讲].{0,40}|Chapter\s+\d+.{0,60}|CHAPTER\s+\d+.{0,60}|[一二三四五六七八九十]{1,3}[、.．].{1,40})\s*$/

export function textToChapters(text: string, title: string): Chapter[] {
  const isMd = /(^|\n)#{1,3}\s+\S/.test(text)
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const chapters: Chapter[] = []
  let cur: Chapter = { title: title || '正文', html: '' }
  const flush = () => { if (cur.html.trim()) chapters.push(cur) }
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) { continue }
    if (isMd && /^#{1,3}\s+/.test(line)) { flush(); cur = { title: line.replace(/^#+\s*/, '').slice(0, 60), html: `<h2>${esc(line.replace(/^#+\s*/, ''))}</h2>` }; continue }
    const m = HEADING.exec(line)
    if (m) { flush(); cur = { title: line.trim().slice(0, 60), html: `<h1>${esc(line.trim())}</h1>` }; continue }
    let t = esc(line)
    if (isMd) t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>')
    cur.html += (/^[-*•]\s+/.test(line) || /^\d+[.、)]\s+/.test(line)) ? `<p class="li">${t}</p>` : `<p>${t}</p>`
  }
  flush()
  // 没有可识别章节且很长：按长度切块（在段落边界）
  if (chapters.length <= 1) {
    const html = chapters.map(c => c.html).join('')
    const paras = html.split(/(?=<p)/).filter(Boolean)
    chapters.length = 0
    if (html.length > 20000) {
      let buf = ''
      for (const p of paras) { buf += p; if (buf.length > 12000) { chapters.push({ title: `${title || '正文'} ${chapters.length + 1}`, html: buf }); buf = '' } }
      if (buf) chapters.push({ title: `${title || '正文'} ${chapters.length + 1}`, html: buf })
    } else chapters.push({ title: title || '正文', html })
  }
  if (!chapters.length) chapters.push({ title: title || '正文', html: '<p>（空文档）</p>' })
  return chapters
}

/* ---------- DOCX → 章节 ---------- */
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'

export function docxToBook(bytes: Uint8Array, fallbackTitle: string): ConvertedBook {
  const files = unzipSync(bytes)
  const doc = files['word/document.xml']; if (!doc) throw new Error('不是有效的 DOCX（缺少 word/document.xml）')
  const xml = new DOMParser().parseFromString(strFromU8(doc), 'application/xml')
  const relsXml = files['word/_rels/document.xml.rels'] ? new DOMParser().parseFromString(strFromU8(files['word/_rels/document.xml.rels']), 'application/xml') : null
  const rels: Record<string, string> = {}
  relsXml?.querySelectorAll('Relationship')?.forEach(r => { rels[r.getAttribute('Id') ?? ''] = r.getAttribute('Target') ?? '' })
  const images: Record<string, Uint8Array> = {}
  const imageName = (target: string) => {
    const clean = target.replace(/^\.\//, '').replace(/^\//, '')
    const name = clean.split('/').pop() || 'img'
    const data = files['word/' + clean] ?? files[clean]
    if (data) images[name] = data
    return name
  }

  const runHtml = (r: Element): string => {
    let out = ''
    const rPr = r.getElementsByTagNameNS(W, 'rPr')[0]
    const bold = !!rPr?.getElementsByTagNameNS(W, 'b').length
    const italic = !!rPr?.getElementsByTagNameNS(W, 'i').length
    r.childNodes.forEach(n => {
      if (n.nodeType !== 1) return
      const el = n as Element
      const tag = el.tagName.split(':').pop()
      if (tag === 't') out += esc(el.textContent ?? '')
      else if (tag === 'tab') out += '\t'
      else if (tag === 'br' || tag === 'cr') out += '<br/>'
      else if (tag === 'drawing') {
        const blip = el.getElementsByTagNameNS(A, 'blip')[0]
        const rid = blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed')
        if (rid && rels[rid]) out += `<img src="images/${esc(imageName(rels[rid]))}" alt=""/>`
      }
    })
    if (!out) return ''
    if (bold) out = `<strong>${out}</strong>`
    if (italic) out = `<em>${out}</em>`
    return out
  }
  const paraHtml = (p: Element): { level: number; html: string } => {
    let html = ''
    p.childNodes.forEach(n => {
      if (n.nodeType !== 1) return
      const tag = (n as Element).tagName.split(':').pop() ?? ''
      if (tag === 'r') html += runHtml(n as Element)
      else if (['hyperlink', 'smartTag', 'ins', 'sdt', 'fldSimple'].includes(tag)) html += Array.from((n as Element).getElementsByTagNameNS(W, 'r')).map(x => runHtml(x)).join('')
    })
    const pStyle = p.getElementsByTagNameNS(W, 'pStyle')[0]
    const style = pStyle?.getAttribute('w:val') ?? pStyle?.getAttributeNS(W, 'val') ?? ''
    const m = /^(?:Heading|heading|标题)\s*([1-3])$/i.exec(style) || /^([1-3])$/.exec(style)
    const outline = p.getElementsByTagNameNS(W, 'outlineLvl')[0]?.getAttribute('w:val') ?? undefined
    const level = m ? Number(m[1]) : (outline !== undefined && outline !== null && Number(outline) < 3 && /^\d+$/.test(outline) ? Number(outline) + 1 : 0)
    return { level, html }
  }

  const body = xml.getElementsByTagNameNS(W, 'body')[0]
  const chapters: Chapter[] = []
  let cur: Chapter = { title: fallbackTitle || '正文', html: '' }
  const flush = () => { if (cur.html.trim()) chapters.push(cur) }
  body?.childNodes.forEach(n => {
    if (n.nodeType !== 1) return
    const tag = (n as Element).tagName.split(':').pop()
    if (tag === 'p') {
      const { level, html } = paraHtml(n as Element)
      if (!html.trim()) return
      if (level >= 1) { flush(); const lv = Math.min(3, level); cur = { title: (n as Element).textContent?.trim().slice(0, 60) || '章节', html: `<h${lv}>${html}</h${lv}>` }; return }
      cur.html += `<p>${html}</p>`
    } else if (tag === 'tbl') {
      let t = '<table>'
      for (const tr of Array.from((n as Element).getElementsByTagNameNS(W, 'tr'))) {
        t += '<tr>'
        for (const tc of Array.from(tr.childNodes)) {
          if ((tc as Element).tagName?.split(':').pop() !== 'tc') continue
          let c = ''
          for (const p of Array.from((tc as Element).getElementsByTagNameNS(W, 'p'))) c += paraHtml(p).html + ' '
          t += `<td>${c}</td>`
        }
        t += '</tr>'
      }
      cur.html += t + '</table>'
    }
  })
  flush()
  if (!chapters.length) chapters.push({ title: fallbackTitle || '正文', html: '<p>（空文档）</p>' })
  let title = fallbackTitle
  const core = files['docProps/core.xml']; if (core) { const t = /<dc:title[^>]*>([^<]+)<\/dc:title>/.exec(strFromU8(core)); if (t) title = t[1] }
  return { title, chapters, images }
}

/* ---------- 组装 EPUB ---------- */
const imgMime = (n: string) => /\.png$/i.test(n) ? 'image/png' : /\.gif$/i.test(n) ? 'image/gif' : /\.webp$/i.test(n) ? 'image/webp' : 'image/jpeg'

export function buildEpub(book: ConvertedBook): Uint8Array {
  const enc = new TextEncoder()
  const files: Record<string, any> = {
    mimetype: [enc.encode('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': enc.encode(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
  }
  const title = esc(book.title || '未命名')
  const spine = book.chapters.map((_, i) => `<itemref idref="ch${i}"/>`).join('')
  const manifest = book.chapters.map((_, i) => `<item id="ch${i}" href="ch${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')
    + Object.keys(book.images).map((n, i) => `<item id="img${i}" href="images/${esc(n)}" media-type="${imgMime(n)}"/>`).join('')
    + `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`
  files['OEBPS/content.opf'] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:local-convert</dc:identifier><dc:title>${title}</dc:title><dc:language>zh</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest>${manifest}</manifest><spine>${spine}</spine></package>`)
  files['OEBPS/nav.xhtml'] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><h1>目录</h1><ol>${book.chapters.map((c, i) => `<li><a href="ch${i}.xhtml">${esc(c.title)}</a></li>`).join('')}</ol></nav></body></html>`)
  book.chapters.forEach((c, i) => {
    files[`OEBPS/ch${i}.xhtml`] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(c.title)}</title><style>p{margin:0 0 1em;text-indent:2em}p.li{text-indent:0}h1,h2,h3{margin:1.4em 0 .8em}table{border-collapse:collapse}td{border:1px solid #ccc;padding:4px 8px}img{max-width:100%}code{font-family:monospace}</style></head><body>${c.html}</body></html>`)
  })
  for (const [n, data] of Object.entries(book.images)) files[`OEBPS/images/${n}`] = data
  return zipSync(files, { level: 6 })
}

/** 统一入口：按扩展名把字节转成可打开的 File（EPUB/PDF 原样，其余转 EPUB） */
export function toOpenableFile(name: string, bytes: Uint8Array): { file: File; converted: boolean; title: string } {
  const ext = (name.split('.').pop() || '').toLowerCase()
  const base = name.replace(/\.[^.]+$/, '')
  const copy = new Uint8Array(bytes)
  if (ext === 'epub') return { file: new File([copy], name, { type: 'application/epub+zip' }), converted: false, title: base }
  if (ext === 'pdf') return { file: new File([copy], name, { type: 'application/pdf' }), converted: false, title: base }
  if (ext === 'docx') { const b = docxToBook(copy, base); return { file: new File([new Uint8Array(buildEpub(b))], base + '.epub', { type: 'application/epub+zip' }), converted: true, title: b.title } }
  if (CONVERTIBLE.includes(ext)) { const b = { title: base, chapters: textToChapters(decodeText(copy), base), images: {} }; return { file: new File([new Uint8Array(buildEpub(b))], base + '.epub', { type: 'application/epub+zip' }), converted: true, title: base } }
  throw new Error('暂不支持的格式：' + (ext || '未知') + '。支持 EPUB / PDF / TXT / Markdown / DOCX；MOBI 请先用 Calibre 免费转成 EPUB。')
}
