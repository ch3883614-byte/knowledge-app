// 选中内容的语境：判定「词 / 句子 / 段落」，并取所在句、所在段、上下段（EPUB 与 PDF 共用）
import type { SelKind } from '../types'

const SENT_END = /[。！？!?…]/ // 句末标点（英文句点需后随空白或收尾符号，见 sentenceAround）
const CLOSERS = /[」』）”’"\]]/ // 句末标点后面的收尾符号
const norm = (s: string) => s.replace(/\s+/g, '')

export const cleanWs = (s: string) => s.replace(/\s+/g, ' ').trim()

/** 超长时截断并加省略号；keep='end' 保留末尾（上一段只取靠近本段的部分） */
export const capText = (s: string, max: number, keep: 'start' | 'end' = 'start') => {
  if (s.length <= max) return s
  const cut = keep === 'start' ? s.slice(0, max) : s.slice(s.length - max) // 不把一个字符（代理对）截成两半
  const whole = /[\uD800-\uDBFF]$/.test(cut) && keep === 'start' ? cut.slice(0, -1) : /^[\uDC00-\uDFFF]/.test(cut) && keep === 'end' ? cut.slice(1) : cut
  return keep === 'start' ? whole + '…' : '…' + whole
}

/** 类型：覆盖所在段落 85% 以上 → 段落；不含句末标点且不超过 15 字 → 词；其余 → 句子 */
export function classifySelection(selText: string, paraText: string): SelKind {
  const s = norm(selText), p = norm(paraText)
  if (p && s.length >= p.length * 0.85) return 'paragraph'
  if (s.length <= 15 && !SENT_END.test(s)) return 'word'
  return 'sentence'
}

/** full[lo,hi) 范围内、包含 [s,e) 的那一句话 */
export function sentenceAround(full: string, s: number, e: number, lo: number, hi: number): string {
  let a = lo
  for (let k = s - 1; k >= lo; k--) {
    const ch = full[k]
    if (ch === '\n' || SENT_END.test(ch) || (ch === '.' && (k + 1 >= hi || /[\s"”」]/.test(full[k + 1])))) {
      a = k + 1
      while (a < s && CLOSERS.test(full[a])) a++
      break
    }
  }
  let b = hi
  if (e > s && e <= hi && (SENT_END.test(full[e - 1]) || full[e - 1] === '.' && (e >= hi || /[\s"”」]/.test(full[e])))) b = e
  else for (let k = e; k < hi; k++) {
    const ch = full[k]
    if (ch === '\n' || SENT_END.test(ch) || (ch === '.' && (k + 1 >= hi || /[\s"”」]/.test(full[k + 1])))) {
      b = k + 1
      while (b < hi && CLOSERS.test(full[b])) b++
      break
    }
  }
  return cleanWs(full.slice(a, b))
}

/** 把一组段落文本依次定位到 full 中的位置（忽略空白后顺序匹配），得到每段在 full 里的 [起, 止)；找不到的为 null */
export function paraRanges(full: string, paras: string[]): Array<[number, number] | null> {
  let nm = ''; const map: number[] = []
  for (let i = 0; i < full.length; i++) if (!/\s/.test(full[i])) { nm += full[i]; map.push(i) }
  // nidx[full 下标] = 该位置之前（不含）的非空白字符数，即其在 nm 中的下标
  const nidx = new Array<number>(full.length + 1); let c = 0
  for (let i = 0; i <= full.length; i++) { nidx[i] = c; if (i < full.length && !/\s/.test(full[i])) c++ }
  const starts: number[] = []; let st = 0
  for (const p of paras) {
    const needle = norm(p).slice(0, 40)
    const k = needle ? nm.indexOf(needle, nidx[Math.min(st, full.length)]) : -1
    starts.push(k >= 0 ? map[k] : -1)
    if (k >= 0) st = map[k] + 1
  }
  return starts.map((s, i) => {
    if (s < 0) return null
    for (let j = i + 1; j < starts.length; j++) if (starts[j] >= 0) return [s, starts[j]] as [number, number]
    return [s, full.length] as [number, number]
  })
}

;(globalThis as any).__ctxUtil = { classifySelection, sentenceAround, paraRanges, capText } // 测试用
