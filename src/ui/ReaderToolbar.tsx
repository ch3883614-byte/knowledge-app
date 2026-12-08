// 阅读器上方的工具条：目录、字号、滚动/翻页、翻页按钮、进度
import type { LocationInfo, ReaderApi } from '../types'

interface Props {
  api: ReaderApi | null
  isPdf: boolean
  fontSize: number
  pdfScale: number
  flow: 'scrolled' | 'paginated'
  loc: LocationInfo | null
  onFont: (delta: number) => void
  onPdfScale: (factor: number) => void
  onFlow: (f: 'scrolled' | 'paginated') => void
}

export default function ReaderToolbar({ api, isPdf, fontSize, pdfScale, flow, loc, onFont, onPdfScale, onFlow }: Props) {
  const toc = api?.toc ?? []
  return (
    <div className="rtoolbar" id="rtoolbar">
      {!isPdf && (
        <select id="tocSelect" className="toc" defaultValue="" onChange={e => { if (e.target.value && api) api.goTo(e.target.value) }}>
          <option value="">目录</option>
          {toc.map((t, i) => <option key={i} value={t.href}>{'　'.repeat(t.depth)}{t.label}</option>)}
        </select>
      )}
      <button id="fontMinus" className="tb" title="缩小字号" onClick={() => isPdf ? onPdfScale(1 / 1.15) : onFont(-1)}>A−</button>
      <span className="fsize" id="fontSizeLabel">{isPdf ? Math.round(pdfScale * 100) + '%' : fontSize + 'px'}</span>
      <button id="fontPlus" className="tb" title="放大字号" onClick={() => isPdf ? onPdfScale(1.15) : onFont(1)}>A＋</button>
      {!isPdf && (
        <button id="flowToggle" className="tb" onClick={() => onFlow(flow === 'scrolled' ? 'paginated' : 'scrolled')} title="切换滚动 / 翻页">{flow === 'scrolled' ? '滚动' : '翻页'}</button>
      )}
      {api && (
        <>
          <button id="pagePrev" className="tb" onClick={() => api.goLeft()} title={isPdf ? '上一页（PageUp）' : '上一页（←）'}>‹</button>
          <button id="pageNext" className="tb" onClick={() => api.goRight()} title={isPdf ? '下一页（PageDown）' : '下一页（→）'}>›</button>
        </>
      )}
      <span className="loc" id="locLabel">{loc ? (isPdf ? `第 ${loc.label || 1} / ${loc.total || '?'} 页` : `${loc.label ? loc.label + ' · ' : ''}${Math.round((loc.fraction || 0) * 100)}%`) : ''}</span>
    </div>
  )
}
