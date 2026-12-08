// 概念图谱视图（SVG）：底图极淡连线、悬停亮彩色连线、点击选中；滚轮缩放、拖动平移
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildGraph, W, H, lighten } from './layout'
import type { ConceptGraph } from '../ai/validate'

interface Props {
  graph: ConceptGraph
  selected?: string | null
  onSelect: (name: string) => void
  faint: boolean
  hideAi: boolean
  className?: string
}

export default function ConceptGraphView({ graph, selected, onSelect, faint, hideAi, className }: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; w: number; h: number } | null>(null)
  const built = useMemo(() => buildGraph(graph), [graph])
  const nodes = built.nodes.filter(n => !(hideAi && n.ai))
  const ids = new Set(nodes.map(n => n.id))
  const edges = built.edges.filter(e => ids.has(e.a) && ids.has(e.b))
  const focus = hover || selected || null
  const svgRef = useRef<SVGSVGElement>(null)

  // 换图时复位视图
  useEffect(() => { setView({ x: 0, y: 0, k: 1 }); setHover(null) }, [graph])

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const rect = svgRef.current!.getBoundingClientRect()
    const mx = (e.clientX - rect.left) / rect.width * W, my = (e.clientY - rect.top) / rect.height * H
    const k2 = Math.max(0.5, Math.min(2.6, view.k * (e.deltaY < 0 ? 1.12 : 0.89)))
    setView({ x: mx - (mx - view.x) * k2 / view.k, y: my - (my - view.y) * k2 / view.k, k: k2 })
  }
  const onMouseDown = (e: React.MouseEvent) => {
    const t = e.target as Element | null
    if (t && typeof t.closest === 'function' && t.closest('.gnode')) return
    e.preventDefault()
    const rect = svgRef.current!.getBoundingClientRect()
    const d = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, w: rect.width, h: rect.height }
    dragRef.current = d
    const mv = (ev: MouseEvent) => { setView({ x: d.ox + (ev.clientX - d.sx) * (W / d.w), y: d.oy + (ev.clientY - d.sy) * (H / d.h), k: view.k }) }
    const up = () => { dragRef.current = null; window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
  }

  return (
    <svg ref={svgRef} className={'cgraph ' + (className ?? '')} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onWheel={onWheel} onMouseDown={onMouseDown}>
      <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
        {edges.map((e, i) => {
          const a = built.nodes.find(n => n.id === e.a)!, b = built.nodes.find(n => n.id === e.b)!
          const on = !!(focus && (e.a === focus || e.b === focus))
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? e.color : '#A3ABB5'} strokeWidth={on ? 1.2 + e.s * 0.45 : 0.9} opacity={on ? 0.95 : (faint ? 0.10 : 0)} strokeLinecap="round" style={{ pointerEvents: 'none' }} data-edge="1" data-on={on ? '1' : '0'} />
        })}
        {nodes.map(n => {
          const near = !focus || focus === n.id || edges.some(e => (e.a === focus && e.b === n.id) || (e.b === focus && e.a === n.id))
          const sel = selected === n.name || selected === n.id, hov = hover === n.id
          const stroke = (sel || hov) ? '#0B58CF' : (n.ai ? '#8A94A0' : '#FFFFFF')
          return (
            <g key={n.id} className="gnode" data-node={n.id} data-name={n.name} opacity={near ? 1 : 0.42}
              onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => onSelect(n.name)} style={{ cursor: 'pointer' }}>
              <circle cx={n.x} cy={n.y} r={n.r} fill={n.ai ? lighten(n.color, 0.5) : n.color} stroke={stroke} strokeWidth={(sel || hov) ? 2.4 : 1.5} strokeDasharray={n.ai ? '3 2.4' : undefined} />
              <text x={n.x} y={n.y + n.r + 14} fontSize={n.core ? 14 : 12.5} fontWeight={n.core ? 600 : 400} textAnchor="middle" fill={(sel || hov) ? '#0B58CF' : (n.core ? '#1A2029' : '#2b3646')}>{n.name}</text>
            </g>
          )
        })}
      </g>
    </svg>
  )
}
