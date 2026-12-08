import type { ReactNode } from 'react'

/** 轻量 Markdown 渲染：**粗体**、*斜体*、`代码`、# 标题、- / 1. 列表、空行分段 */
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
      : p.startsWith('`') && p.endsWith('`') ? <code key={i}>{p.slice(1, -1)}</code>
      : p)
}
export default function renderMd(text: string): ReactNode[] {
  const out: ReactNode[] = []
  text.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd()
    const h = /^#{1,4}\s+(.*)$/.exec(line)
    if (h) { out.push(<div key={i} className="md-h">{inline(h[1])}</div>); return }
    const li = /^\s*(?:[-*•]|\d+[.、)])\s+(.*)$/.exec(line)
    if (li) { out.push(<div key={i} className="md-li">• {inline(li[1])}</div>); return }
    if (line.trim() === '') { out.push(<div key={i} className="md-gap" />); return }
    out.push(<div key={i} className="md-p">{inline(line)}</div>)
  })
  return out
}

