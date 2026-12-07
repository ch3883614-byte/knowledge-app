// 左栏：书架（阶段 0：示例文件 + 本地文件）
import type { Source } from '../types'

interface Props {
  sources: Source[]
  currentId: string | null
  onOpenSample: (name: string, label: string, type: 'epub' | 'pdf') => void
  onOpenFile: (file: File) => void
}

const SAMPLES = [
  { name: 'sample.epub', label: '《规训与权力》示例 EPUB', type: 'epub' as const },
  { name: 'sample_zh.pdf', label: '中文横排示例 PDF', type: 'pdf' as const },
  { name: 'vertical_jp.pdf', label: '日文竖排示例 PDF（专项验证）', type: 'pdf' as const },
]

export default function Sidebar({ sources, currentId, onOpenSample, onOpenFile }: Props) {
  return (
    <aside className="side">
      <h4>示例文件</h4>
      {SAMPLES.map(s => (
        <div key={s.name} className="item" data-sample={s.name} onClick={() => onOpenSample(s.name, s.label, s.type)}>{s.label}</div>
      ))}
      <h4>书架</h4>
      {sources.length === 0 && <div className="muted">尚未导入</div>}
      {sources.map(s => <div key={s.id} className={'item' + (s.id === currentId ? ' on' : '')}><span>{s.title}</span><small>{s.type}</small></div>)}
      <h4>导入</h4>
      <label className="item file">
        <input type="file" id="fileInput" accept=".epub,.pdf" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) onOpenFile(f) }} />
        打开本地 EPUB / PDF…
      </label>
      <div className="foot">阶段 0 骨架 · 数据存于本地 SQLite</div>
    </aside>
  )
}
