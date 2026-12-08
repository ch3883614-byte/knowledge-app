// 概念图谱布局与配色（定稿 V6）
// 中心概念固定在画面正中；其余概念用"最佳候选采样"均匀随机落位，位置不表达关系。
import type { ConceptGraph, ConceptItem } from '../ai/validate'

export const CORE_COLOR = '#5E8FC7'
const BLUE = '#7FAFD9', CORAL = '#F08A7E', PURPLE = '#A98BD6', GREY = '#B0B7C0'

/** 关系类型 → 颜色（与中心的关系决定节点颜色） */
export function relationColor(relation: string): string {
  if (/共通|类比|例证|定义/.test(relation)) return BLUE
  if (/对立|承接|替代|反对/.test(relation)) return CORAL
  if (/组成|依赖|延伸|派生/.test(relation)) return PURPLE
  return GREY
}

export function relationGroup(relation: string): string {
  if (/共通|类比|例证|定义/.test(relation)) return '共通 · 类比 · 例证'
  if (/对立|承接|替代|反对/.test(relation)) return '对立 · 承接'
  if (/组成|依赖|延伸|派生/.test(relation)) return '组成 · 依赖'
  return '相关'
}

export function lighten(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16)
  const f = (c: number) => Math.round(c + (255 - c) * amt)
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`
}

export interface GNode { id: string; name: string; x: number; y: number; core: boolean; ai: boolean; color: string; r: number; item?: ConceptItem; degree: number }
export interface GEdge { a: string; b: string; type: string; s: number; color: string }

export const W = 1000, H = 640

/** 把抽取结果转换为节点与边（所有边都连向中心）并布局 */
export function buildGraph(g: ConceptGraph): { nodes: GNode[]; edges: GEdge[] } {
  const centerId = 'c'
  const seen = new Set<string>()
  const nodes: GNode[] = [{ id: centerId, name: g.center, x: W / 2, y: H / 2, core: true, ai: false, color: CORE_COLOR, r: 14, degree: 0 }]
  const edges: GEdge[] = []
  g.concepts.forEach((c, i) => {
    const key = (c.name || '').trim()
    if (!key || key === g.center || seen.has(key)) return
    seen.add(key)
    const id = 'n' + i
    const ai = /AI|延伸/.test(c.origin || '')
    const color = relationColor(c.relation)
    nodes.push({ id, name: key, x: 0, y: 0, core: false, ai, color, r: 5.5, item: c, degree: 1 })
    edges.push({ a: centerId, b: id, type: c.relation, s: c.strength, color })
  })
  // 节点大小 = 关联数
  nodes.forEach(n => { if (!n.core) n.r = 5.5 + Math.min(5, n.degree * 0.9) })
  layout(nodes)
  return { nodes, edges }
}

const labelW = (n: GNode) => n.name.length * 12.5 + 14

/** 均匀随机散布 + 多轮分离，保证标签互不遮挡 */
export function layout(nodes: GNode[], seedX0 = 80, seedX1 = W - 80, seedY0 = 56, seedY1 = H - 60) {
  const placed: GNode[] = []
  const score = (p: GNode) => {
    let m = Infinity
    placed.forEach(q => {
      const dx = (p.x - q.x) / (labelW(p) / 2 + labelW(q) / 2 + 22), dy = (p.y - q.y) / 40
      const d = dx * dx + dy * dy
      if (d < m) m = d
    })
    return m
  }
  const core = nodes.find(n => n.core)
  if (core) { core.x = W / 2; core.y = H / 2; placed.push(core) }
  nodes.forEach(n => {
    if (n.core) return
    let best = { x: 0, y: 0 }, bm = -1
    for (let i = 0; i < 32; i++) {
      const p = { x: seedX0 + Math.random() * (seedX1 - seedX0), y: seedY0 + Math.random() * (seedY1 - seedY0) }
      const s = score({ ...n, x: p.x, y: p.y })
      if (s > bm) { bm = s; best = p }
    }
    n.x = best.x; n.y = best.y; placed.push(n)
  })
  for (let pass = 0; pass < 30; pass++) for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j]
    const dx = b.x - a.x, dy = b.y - a.y, adx = Math.abs(dx), ady = Math.abs(dy)
    const w = (labelW(a) + labelW(b)) / 2 + 6, h = 26
    if (adx < w && ady < h) {
      const push = (Math.min(w - adx, h - ady)) / 2 + 0.5, sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1
      if (!a.core && !b.core) { if (w - adx < h - ady) { a.x -= sx * push; b.x += sx * push } else { a.y -= sy * push; b.y += sy * push } }
      else { const o = a.core ? b : a, s2 = a.core ? 1 : -1; if (w - adx < h - ady) o.x += s2 * sx * push * 2; else o.y += s2 * sy * push * 2 }
    }
  }
}
