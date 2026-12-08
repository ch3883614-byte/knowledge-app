// 全局概念图谱：全屏覆盖层，所有概念（跨书）均匀散布；悬停亮连线；点击出详细介绍；可搜索、可继续展开
import { useEffect, useMemo, useRef, useState } from 'react'
import { streamChat, aiConfig, detectMode } from '../ai/client'
import { extractAroundPrompt } from '../ai/prompts'
import { parseConceptGraph } from '../ai/validate'
import { saveConceptSet, saveExtraction, globalConceptGraph, type GlobalNode, type GlobalEdge } from '../store/db'
import { relationColor, relationGroup, lighten } from './layout'

interface Props {
  onClose: () => void
  onChanged: () => void
}

const W = 1200, H = 760
interface LNode extends GlobalNode { x: number; y: number; r: number; color: string }
const labelW = (n: LNode) => n.name.length * 12.5 + 10

/** 均匀随机落位（最佳候选采样）+ 标签分离 */
function layout(nodes: GlobalNode[], edges: GlobalEdge[]): LNode[] {
  const maxDeg = Math.max(1, ...nodes.map(n => n.degree))
  const rel = new Map<string, GlobalEdge>()
  for (const e of edges) { const k = e.a; const p = rel.get(k); if (!p || e.strength > p.strength) rel.set(k, e); const k2 = e.b; const p2 = rel.get(k2); if (!p2 || e.strength > p2.strength) rel.set(k2, e) }
  const ns: LNode[] = nodes.map(n => ({ ...n, x: 0, y: 0, r: 6 + 10 * Math.sqrt(n.degree / maxDeg), color: relationColor(rel.get(n.name)?.relation ?? '相关') }))
  const placed: LNode[] = []
  const pad = 60
  const score = (p: { x: number; y: number }) => {
    let best = Infinity
    for (const q of placed) { const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y); const d = Math.max(dx / (W * 0.9), dy / (H * 0.9), Math.hypot(dx, dy)); if (d < best) best = d }
    const edge = Math.min(p.x, W - p.x, p.y, H - p.y)
    return Math.min(best, edge * 2)
  }
  for (const n of ns) {
    let best = { x: W / 2, y: H / 2 }, bm = -1
    for (let i = 0; i < 24; i++) {
      const p = { x: pad + Math.random() * (W - pad * 2), y: pad + Math.random() * (H - pad * 2) }
      const s = score(p); if (s > bm) { bm = s; best = p }
    }
    n.x = best.x; n.y = best.y; placed.push(n)
  }
  for (let pass = 0; pass < 40; pass++) for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    const a = ns[i], b = ns[j], dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy)
    const w = (labelW(a) + labelW(b)) / 2 + 6, h = 30
    if (adx < w && ady < h) {
      const push = (Math.min(w - adx, h - ady)) / 2 + 0.5, sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1
      if (w - adx < h - ady) { a.x -= sx * push; b.x += sx * push } else { a.y -= sy * push; b.y += sy * push }
    }
  }
  for (const n of ns) { n.x = Math.max(40, Math.min(W - 40, n.x)); n.y = Math.max(30, Math.min(H - 30, n.y)) }
  return ns
}

export default function GlobalGraph({ onClose, onChanged }: Props) {
  const [data, setData] = useState<{ nodes: LNode[]; edges: GlobalEdge[] }>({ nodes: [], edges: [] })
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)

  const load = async () => {
    const g = await globalConceptGraph()
    setData({ nodes: layout(g.nodes, g.edges), edges: g.edges })
  }
  useEffect(() => { load() }, [])
  // 初始视图：按容器大小等比适配并居中，保证文字大小接近真实像素
  const fitRef = useRef<() => void>(() => {})
  const skipFit = useRef(false)
  useEffect(() => {
    const fit = () => { if (skipFit.current) { skipFit.current = false; return } const svg = svgRef.current; if (!svg) return; const r = svg.getBoundingClientRect(); if (!r.width) return; const k = Math.min(r.width / W, r.height / H, 1.5); setView({ k, x: (r.width - W * k) / 2, y: (r.height - H * k) / 2 }) }
    fitRef.current = fit
    fit(); const t = setTimeout(fit, 50)
    window.addEventListener('resize', fit); return () => { window.removeEventListener('resize', fit); clearTimeout(t) }
  }, [data.nodes.length > 0, !!sel]) // 详情面板开合改变画布宽度时重新适配
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h) }, [onClose])
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 2500); return () => clearTimeout(t) }, [msg])

  const focus = hover || sel
  const match = (n: LNode) => !q.trim() || n.name.includes(q.trim()) || n.origin.includes(q.trim())
  const byName = useMemo(() => new Map(data.nodes.map(n => [n.name, n])), [data])
  const cur = sel ? byName.get(sel) : null
  const curEdges = cur ? data.edges.filter(e => e.a === cur.name || e.b === cur.name).sort((a, b) => b.strength - a.strength) : []

  // 让某个节点居中
  const centerOn = (n: LNode) => {
    const svg = svgRef.current; if (!svg) return
    skipFit.current = true
    const r = svg.getBoundingClientRect()
    const k = Math.max(view.k, 1.2)
    setView({ k, x: (W / 2 - n.x) * k, y: (H / 2 - n.y) * k })
    void r
  }

  const expand = async () => {
    if (!cur) return
    setBusy(true)
    try {
      const cfg = aiConfig()
      const raw = await streamChat(extractAroundPrompt(cur.name), { mode: detectMode(), apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model, json: true, onDelta: () => {} })
      const g = parseConceptGraph(raw)
      await saveExtraction(null, 'concepts', JSON.stringify(g))
      await saveConceptSet(g, null, null)
      await load(); onChanged()
      setMsg(`已展开：新增 ${g.concepts.length} 个关联概念`)
    } catch (e: any) { setMsg('展开失败：' + (e.message || e)) }
    finally { setBusy(false) }
  }

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const svg = svgRef.current!; const r = svg.getBoundingClientRect()
    const mx = (e.clientX - r.left) / r.width * W, my = (e.clientY - r.top) / r.height * H
    const k2 = Math.max(0.35, Math.min(3, view.k * (e.deltaY < 0 ? 1.12 : 0.89)))
    setView({ k: k2, x: mx - (mx - view.x) * k2 / view.k, y: my - (my - view.y) * k2 / view.k })
  }

  return (
    <div className="ggOverlay" id="globalGraph">
      <div className="ggBar">
        <b>概念全图</b>
        <span className="muted">{data.nodes.length} 个概念 · {data.edges.length} 条关系 · 来自你历次生成的图谱</span>
        <input id="ggSearch" className="ggSearch" placeholder="搜索概念…" value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { const n = data.nodes.find(n => match(n) && n.name.includes(q.trim())); if (n) { setSel(n.name); centerOn(n) } } }} />
        <span className="muted">滚轮缩放 · 拖动平移 · 回车定位 · Esc 关闭</span>
        <button className="ggClose" id="ggClose" onClick={onClose} title="关闭（Esc）">×</button>
        {msg && <span className="graphMsg ggMsg">{msg}</span>}
      </div>
      <div className="ggBody">
        <svg className="ggSvg" ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onWheel={onWheel}
          onMouseDown={e => { const svg = svgRef.current!; const r = svg.getBoundingClientRect(); dragRef.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y }; const mv = (ev: MouseEvent) => { if (!dragRef.current) return; const d = dragRef.current; setView(v => ({ ...v, x: d.ox + (ev.clientX - d.sx) * (W / r.width), y: d.oy + (ev.clientY - d.sy) * (H / r.height) })) }; const up = () => { dragRef.current = null; window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }; window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up) }}
          onClick={(e) => { if (!(e.target as Element).closest('.gnode')) setSel(null) }}>
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {data.edges.map((e, i) => {
              const a = byName.get(e.a), b = byName.get(e.b); if (!a || !b) return null
              const on = !!focus && (e.a === focus || e.b === focus)
              return <line key={i} data-edge={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? relationColor(e.relation) : '#A3ABB5'} strokeWidth={on ? 1.2 + e.strength * 0.45 : 0.8} opacity={on ? 0.95 : 0.12} />
            })}
            {data.nodes.map(n => {
              const near = !focus || focus === n.name || data.edges.some(e => (e.a === focus && e.b === n.name) || (e.b === focus && e.a === n.name))
              const dim = q.trim() && !match(n)
              const hov = hover === n.name, s = sel === n.name
              return (
                <g key={n.id} className="gnode" data-gnode={n.name} opacity={dim ? 0.15 : near ? 1 : 0.45} style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHover(n.name)} onMouseLeave={() => setHover(null)} onClick={() => setSel(n.name)}>
                  <circle cx={n.x} cy={n.y} r={n.r} fill={n.centers ? n.color : lighten(n.color, 0.45)} stroke={s || hov ? '#0B58CF' : '#FFFFFF'} strokeWidth={s || hov ? 2.6 : 1.4} strokeDasharray={n.centers ? undefined : '3 2.4'} />
                  <text x={n.x} y={n.y + n.r + 13} fontSize={n.centers ? 13 : 11.5} fontWeight={n.centers ? 600 : 400} textAnchor="middle" fill={s || hov ? '#0B58CF' : n.centers ? '#1A2029' : '#4a5568'}>{n.name}</text>
                </g>
              )
            })}
          </g>
        </svg>
        {cur && (
          <aside className="ggDetail" id="ggDetail">
            <div className="crumbPath">{cur.centers ? '曾作为中心概念' : '关联概念'}{cur.year && <> · {cur.year}</>}</div>
            <h3>{cur.name}</h3>
            {cur.origin && <div className="kv">出处：{cur.origin}</div>}
            {cur.sources.length > 0 && <div className="kv">见于：{cur.sources.map(s => `《${s}》`).join('、')}</div>}
            <div className="kv muted">关联 {curEdges.length} 个概念</div>
            <div className="ggRels">
              {curEdges.map((e, i) => { const other = e.a === cur.name ? e.b : e.a; return (
                <div key={i} className="ggRel" onClick={() => { const n = byName.get(other); if (n) { setSel(other); centerOn(n) } }}>
                  <i style={{ background: relationColor(e.relation) }} /><span className="relName">{other}</span><span className="relType">{relationGroup(e.relation)}</span><span className="relS">{'●'.repeat(Math.max(1, Math.min(5, e.strength)))}</span>
                </div>) })}
            </div>
            <div className="ops">
              <button className="pri" id="ggExpand" disabled={busy} onClick={expand}>{busy ? '展开中…' : '以此为中心继续展开'}</button>
              <button onClick={() => centerOn(cur)}>居中</button>
            </div>
          </aside>
        )}
      </div>
      <div className="ggLegend legend">
        <span><i style={{ background: '#7FAFD9' }} />共通 · 类比 · 例证</span><span><i style={{ background: '#F08A7E' }} />对立 · 承接</span><span><i style={{ background: '#A98BD6' }} />组成 · 依赖</span><span><i style={{ background: '#B0B7C0' }} />相关</span>
        <span><i className="dashed" />仅作为关联出现</span>
      </div>
    </div>
  )
}
