// 概念探索（全屏）：以一个概念为起点，点击任意概念"以此为中心继续展开"，新概念围绕它生长；悬停亮线、详情卡、搜索定位
import { useEffect, useMemo, useRef, useState } from 'react'
import { streamChat, aiConfig, detectMode } from '../ai/client'
import { extractAroundPrompt } from '../ai/prompts'
import { parseConceptGraph, type ConceptGraph, type ConceptItem } from '../ai/validate'
import { saveConceptSet, saveExtraction } from '../store/db'
import { buildGraph } from './layout'
import { relationColor, relationGroup, lighten } from './layout'

interface Props {
  seed: ConceptGraph | null
  onClose: () => void
  onChanged: () => void
}

const W = 1200, H = 760
interface XNode { id: string; name: string; x: number; y: number; r: number; color: string; core: boolean; ai: boolean; year: string; origin: string; degree: number }
interface XEdge { a: string; b: string; relation: string; strength: number; color: string }
const labelW = (n: XNode) => n.name.length * 12.5 + 10

/** 把新节点围绕锚点落位（尽量朝画布中心一侧，保持在画面内），然后对全部节点做标签分离 */
function placeAround(fresh: XNode[], anchor: XNode, all: XNode[]): void {
  const margin = 60
  const cx = W / 2, cy = H / 2
  const toward = Math.atan2(cy - anchor.y, cx - anchor.x) // 朝画布中心的方向
  for (const n of fresh) {
    let best = { x: anchor.x + 200, y: anchor.y }, bestScore = -Infinity
    for (let i = 0; i < 24; i++) {
      const ang = (Math.abs(anchor.x - cx) < 200 && Math.abs(anchor.y - cy) < 200) ? Math.random() * Math.PI * 2 : toward + (Math.random() - 0.5) * Math.PI * 1.1
      const rad = 170 + Math.random() * 110
      const p = { x: anchor.x + Math.cos(ang) * rad, y: anchor.y + Math.sin(ang) * rad }
      if (p.x < margin || p.x > W - margin || p.y < margin || p.y > H - margin) continue
      let dmin = Infinity
      for (const o of all) if (o !== n) { const dx = o.x - p.x, dy = o.y - p.y; const d = dx * dx * 0.35 + dy * dy; if (d < dmin) dmin = d }
      if (dmin > bestScore) { bestScore = dmin; best = p }
    }
    n.x = best.x; n.y = best.y
  }
  const clamp = (n: XNode) => { n.x = Math.max(margin, Math.min(W - margin, n.x)); n.y = Math.max(margin, Math.min(H - margin, n.y)) }
  for (let pass = 0; pass < 30; pass++) for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j]
    const dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy)
    const w = (labelW(a) + labelW(b)) / 2 + 6, h = 34
    if (adx < w && ady < h) {
      const push = (Math.min(w - adx, h - ady)) / 2 + 0.5, sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1
      const am = a.core ? 0.15 : 1, bm = b.core ? 0.15 : 1
      const fa = fresh.includes(a) ? 1.6 : 1, fb = fresh.includes(b) ? 1.6 : 1
      if (w - adx < h - ady) { a.x -= sx * push * am * fa; b.x += sx * push * bm * fb } else { a.y -= sy * push * am * fa; b.y += sy * push * bm * fb }
    }
  }
  all.forEach(clamp)
}

/** 展开前把整张图平移，让锚点尽量靠近画布中心（保证周围有空间），且不把任何节点推出画面 */
function recenterAround(all: XNode[], anchor: XNode) {
  const margin = 60
  const minX = Math.min(...all.map(n => n.x)), maxX = Math.max(...all.map(n => n.x)), minY = Math.min(...all.map(n => n.y)), maxY = Math.max(...all.map(n => n.y))
  let dx = W / 2 - anchor.x, dy = H / 2 - anchor.y
  dx = Math.max(margin - minX, Math.min(dx, W - margin - maxX)); dy = Math.max(margin - minY, Math.min(dy, H - margin - maxY))
  for (const n of all) { n.x += dx; n.y += dy }
}

/** 以一个 ConceptGraph 为起点：中心居中，其余按 V6 布局散布 */
function fromSeed(g: ConceptGraph): { nodes: XNode[]; edges: XEdge[] } {
  const b = buildGraph(g)
  const nodes: XNode[] = b.nodes.map(n => {
    const it = n.item as ConceptItem | undefined
    return { id: n.name, name: n.name, x: n.x * (W / 1000), y: n.y * (H / 640), r: n.r, color: n.color, core: n.core, ai: n.ai, year: it?.year ?? '', origin: it?.origin ?? '', degree: n.degree }
  })
  const edges: XEdge[] = b.edges.map(e => ({ a: e.a === 'c' ? g.center : e.a, b: e.b === 'c' ? g.center : e.b, relation: e.type, strength: e.s, color: e.color }))
  return { nodes, edges }
}

export default function GlobalGraph({ seed, onClose, onChanged }: Props) {
  const [nodes, setNodes] = useState<XNode[]>([])
  const [edges, setEdges] = useState<XEdge[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [start, setStart] = useState('')
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; w: number; h: number } | null>(null)
  const fitRef = useRef<() => void>(() => {})
  const skipFit = useRef(false)

  useEffect(() => { if (!seed) return; const { nodes: n, edges: e } = fromSeed(seed); setNodes(n); setEdges(e); setSel(null) }, [seed])
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 3200); return () => clearTimeout(t) }, [msg])
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h) }, [onClose])
  useEffect(() => {
    const fit = () => { if (skipFit.current) { skipFit.current = false; return } const svg = svgRef.current; if (!svg) return; const r = svg.getBoundingClientRect(); if (!r.width) return; const k = Math.min(r.width / W, r.height / H, 1.5); setView({ k, x: (r.width - W * k) / 2, y: (r.height - H * k) / 2 }) }
    fitRef.current = fit; fit(); const t = setTimeout(fit, 50)
    window.addEventListener('resize', fit); return () => { window.removeEventListener('resize', fit); clearTimeout(t) }
  }, [nodes.length > 0, !!sel])

  const byName = useMemo(() => new Map(nodes.map(n => [n.name, n])), [nodes])
  const cur = sel ? byName.get(sel) ?? null : null
  const relsOf = (name: string) => edges.filter(e => e.a === name || e.b === name).map(e => ({ e, other: e.a === name ? e.b : e.a }))
  const centerOn = (n: XNode, k = view.k) => {
    const svg = svgRef.current; if (!svg) return
    skipFit.current = true
    const r = svg.getBoundingClientRect()
    setView({ k, x: r.width / 2 - n.x * k, y: r.height / 2 - n.y * k })
  }

  const extract = async (concept: string, anchor: XNode | null) => {
    setBusy(true)
    try {
      const cfg = aiConfig()
      const full = await streamChat(extractAroundPrompt(concept), { mode: detectMode(), apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model, json: true, onDelta: () => {} })
      const g = parseConceptGraph(full)
      await saveExtraction(null, 'concepts', JSON.stringify(g)); await saveConceptSet(g, null, null)
      setNodes(prev => {
        const fresh: XNode[] = []
        for (const c of g.concepts) {
          if (prev.some(n => n.name === c.name)) continue
          fresh.push({ id: c.name, name: c.name, x: anchor?.x ?? W / 2, y: anchor?.y ?? H / 2, r: 7, color: relationColor(c.relation), core: false, ai: /AI|延伸/.test(c.origin || ''), year: c.year, origin: c.origin, degree: 1 })
        }
        const next = anchor ? prev.map(n => n.name === anchor.name ? { ...n, core: true, r: Math.min(16, n.r + 2) } : n) : prev
        if (anchor) placeAround(fresh, anchor, next)
        else { // 起点：中心居中，其余围绕
          const cx = W / 2, cy = H / 2
          fresh.forEach((n, i) => { const ang = (i / fresh.length) * Math.PI * 2 + Math.random() * 0.4; const rad = 170 + Math.random() * 120; n.x = cx + Math.cos(ang) * rad; n.y = cy + Math.sin(ang) * rad })
        }
        return [...next, ...fresh]
      })
      setEdges(prev => { const out = [...prev]; for (const c of g.concepts) { if (!out.some(e => (e.a === concept && e.b === c.name) || (e.b === concept && e.a === c.name))) out.push({ a: concept, b: c.name, relation: c.relation, strength: c.strength, color: relationColor(c.relation) }) } return out })
      setMsg(`已围绕「${concept}」展开：新增 ${g.concepts.filter(c => !byName.has(c.name)).length} 个概念`)
      onChanged()
    } catch (e: any) { setMsg('展开失败：' + (e.message || e)) }
    finally { setBusy(false) }
  }

  const startFromInput = async () => {
    const name = start.trim(); if (!name) return
    setNodes([{ id: name, name, x: W / 2, y: H / 2, r: 14, color: '#5E8FC7', core: true, ai: false, year: '', origin: '起点', degree: 0 }]); setEdges([]); setSel(name)
    await extract(name, null)
  }

  const focus = hover || sel || null
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault(); const svg = svgRef.current!; const r = svg.getBoundingClientRect()
    const mx = (e.clientX - r.left), my = (e.clientY - r.top)
    const k2 = Math.max(0.4, Math.min(2.8, view.k * (e.deltaY < 0 ? 1.12 : 0.89)))
    setView({ k: k2, x: mx - (mx - view.x) * k2 / view.k, y: my - (my - view.y) * k2 / view.k })
  }

  if (!seed && nodes.length === 0) return (
    <div className="ggOverlay" id="globalGraph">
      <div className="ggBar"><b>概念探索</b><span className="muted">输入一个概念作为起点，之后点任意概念继续展开</span><button className="ggClose" onClick={onClose}>×</button></div>
      <div className="ggStart">
        <input id="ggStartInput" value={start} placeholder="例如：规训权力 / 全景敞视 / 绩效主体" onChange={e => setStart(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') startFromInput() }} />
        <button className="pri" disabled={busy || !start.trim()} onClick={startFromInput}>{busy ? '生成中…' : '开始展开'}</button>
        {msg && <div className="muted">{msg}</div>}
      </div>
    </div>
  )

  return (
    <div className="ggOverlay" id="globalGraph">
      <div className="ggBar">
        <b>概念探索</b><span className="muted" id="ggCount">{nodes.length} 个概念 · {edges.length} 条关系 · 点概念看详情，再"继续展开"</span>
        <input className="ggSearch" id="ggSearch" value={q} placeholder="搜索概念，回车定位" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { const n = byName.get(q.trim()) || nodes.find(x => x.name.includes(q.trim())); if (n) { setSel(n.name); centerOn(n, Math.max(view.k, 1.1)) } } }} />
        <button className="ggClose" onClick={onClose}>×</button>
      </div>
      <div className="ggBody">
        <svg className="ggSvg" id="ggSvg" ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onWheel={onWheel}
          onMouseDown={e => { const r = svgRef.current!.getBoundingClientRect(); dragRef.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, w: r.width, h: r.height } }}
          onMouseMove={e => { const d = dragRef.current; if (!d) return; setView(v => ({ ...v, x: d.ox + (e.clientX - d.sx) * (W / d.w), y: d.oy + (e.clientY - d.sy) * (H / d.h) })) }}
          onMouseUp={() => { dragRef.current = null }} onMouseLeave={() => { dragRef.current = null }}
          onClick={(e) => { const t = e.target as Element | null; if (!(t && typeof t.closest === 'function' && t.closest('.gnode'))) setSel(null) }}>
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {edges.map((e, i) => {
              const a = byName.get(e.a), b = byName.get(e.b); if (!a || !b) return null
              const on = !!focus && (e.a === focus || e.b === focus)
              return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? e.color : '#A3ABB5'} strokeWidth={on ? 1.2 + e.strength * 0.4 : 0.8} opacity={on ? 0.95 : 0.12} style={{ transition: 'opacity .12s' }} />
            })}
            {nodes.map(n => {
              const near = !focus || focus === n.name || relsOf(focus).some(r => r.other === n.name)
              const isSel = sel === n.name, isHov = hover === n.name
              return (
                <g key={n.id} className="gnode" data-gnode={n.name} opacity={near ? 1 : 0.3} style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHover(n.name)} onMouseLeave={() => setHover(null)} onClick={(e) => { e.stopPropagation(); setSel(n.name) }}>
                  <circle cx={n.x} cy={n.y} r={n.r} fill={n.ai ? lighten(n.color, 0.5) : n.color} stroke={(isSel || isHov) ? '#0B58CF' : (n.core ? '#FFFFFF' : '#FFFFFF')} strokeWidth={(isSel || isHov) ? 2.4 : (n.core ? 2 : 1.2)} strokeDasharray={n.ai ? '3 2.4' : undefined} />
                  {n.core && <circle cx={n.x} cy={n.y} r={n.r + 4} fill="none" stroke="#5E8FC7" strokeWidth={1} opacity={0.6} />}
                  <text x={n.x} y={n.y + n.r + 14} fontSize={n.core ? 13.5 : 12.5} fontWeight={n.core ? 600 : 400} textAnchor="middle" fill={(isSel || isHov) ? '#0B58CF' : (n.core ? '#1A2029' : '#2b3646')}>{n.name}</text>
                </g>
              )
            })}
          </g>
        </svg>
        {msg && <div className="ggMsg graphMsg">{msg}</div>}
        {cur && (
          <aside className="ggDetail" id="ggDetail">
            <div className="muted">{cur.core ? '已展开的中心' : '关联概念'}{cur.ai ? ' · AI 延伸' : ''}</div>
            <h3>{cur.name}</h3>
            {cur.year && <div className="kv">年份：{cur.year}</div>}
            {cur.origin && <div className="kv">出处：{cur.origin}</div>}
            <div className="ggRels" id="ggRels">
              {relsOf(cur.name).map(({ e, other }) => (
                <div key={other} className="ggRel" onClick={() => { const n = byName.get(other); if (n) { setSel(other); centerOn(n) } }}>
                  <i style={{ background: e.color }} /><span className="relName">{other}</span><span className="relType">{relationGroup(e.relation)}</span><span className="relS">{'●'.repeat(Math.max(1, Math.min(5, e.strength)))}</span>
                </div>
              ))}
              {relsOf(cur.name).length === 0 && <div className="muted">尚无关联，点下方"继续展开"</div>}
            </div>
            <div className="ops">
              <button className="pri" id="ggExpand" disabled={busy} onClick={() => extract(cur.name, cur)}>{busy ? '展开中…' : '以此为中心继续展开'}</button>
              <button onClick={() => centerOn(cur)}>居中</button>
            </div>
          </aside>
        )}
      </div>
      <div className="ggLegend legend">
        <span><i style={{ background: '#7FAFD9' }} />共通 · 类比 · 例证</span><span><i style={{ background: '#F08A7E' }} />对立 · 承接</span><span><i style={{ background: '#A98BD6' }} />组成 · 依赖</span><span><i style={{ background: '#B0B7C0' }} />相关</span>
        <span><i className="dashed" />AI 延伸</span>
      </div>
    </div>
  )
}
