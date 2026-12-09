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
  onFontSet?: (px: number) => void // 直接输入字号
  onPdfScaleSet?: (scale: number) => void // 直接输入缩放（1 = 100%）
  onPdfScale: (factor: number) => void
  onFlow: (f: 'scrolled' | 'paginated') => void
  trOn?: boolean
  trTarget?: string // auto | 中文 | 英文
  trStatus?: string
  onTrToggle?: () => void
  onTrTarget?: (v: string) => void
}

export default function ReaderToolbar({ api, isPdf, fontSize, pdfScale, flow, loc, onFont, onFontSet, onPdfScaleSet, onPdfScale, onFlow, trOn, trTarget, trStatus, onTrToggle, onTrTarget }: Props) {
  const toc = api?.toc ?? []
  // 字号 / 百分比可直接输入：回车或点别处生效
  const shown = isPdf ? String(Math.round(pdfScale * 100)) : String(fontSize)
  const apply = (raw: string) => {
    const v = parseInt(raw, 10); if (!Number.isFinite(v)) return
    if (isPdf) onPdfScaleSet?.(Math.max(0.5, Math.min(5, v / 100))); else onFontSet?.(Math.max(12, Math.min(32, v)))
  }
  return (
    <div className="rtoolbar" id="rtoolbar">
      {!isPdf && (
        <select id="tocSelect" className="toc" defaultValue="" onChange={e => { if (e.target.value && api) api.goTo(e.target.value) }}>
          <option value="">目录</option>
          {toc.map((t, i) => <option key={i} value={t.href}>{'　'.repeat(t.depth)}{t.label}</option>)}
        </select>
      )}
      <button id="fontMinus" className="tb" title="缩小字号" onClick={() => isPdf ? onPdfScale(1 / 1.15) : onFont(-1)}>A−</button>
      <input id="fontInput" className="fsize" key={(isPdf ? 'p' : 'e') + shown} defaultValue={shown} inputMode="numeric"
        title={isPdf ? '输入缩放百分比，回车生效' : '输入字号（像素），回车生效'}
        onKeyDown={e => { if (e.key === 'Enter') { apply((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur() } if (e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
        onBlur={e => apply(e.target.value)} />
      <button id="fontPlus" className="tb" title="放大字号" onClick={() => isPdf ? onPdfScale(1.15) : onFont(1)}>A＋</button>
      {!isPdf && (
        <button id="flowToggle" className="tb" onClick={() => onFlow(flow === 'scrolled' ? 'paginated' : 'scrolled')} title="切换滚动 / 翻页">{flow === 'scrolled' ? '滚动' : '翻页'}</button>
      )}
      {onTrToggle && (
        <span className="trGroup" id="trGroup">
          <button id="trToggle" className={'tb tr ' + (trOn ? 'on' : '')} title={isPdf ? '左侧原文、右侧整页译文，翻页时按需生成' : '在每段原文下方显示译文，随滚动按需生成'} onClick={onTrToggle}>对照翻译{trOn ? ' ●' : ''}</button>
          {trOn && <select id="trTarget" className="trSel" value={trTarget} onChange={e => onTrTarget?.(e.target.value)} title="自动：中文译成英文，其他语言译成中文">
            <option value="auto">自动</option><option value="中文">中文</option><option value="英文">英文</option>
          </select>}
          {trOn && trStatus && <span className="trStatus" id="trStatus">{trStatus}</span>}
        </span>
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
