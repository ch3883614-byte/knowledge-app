// 左栏：示例文件 + 书架（点击书名可重新打开）
import type { Source } from '../types'

interface Props {
  sources: Source[]
  currentId: string | null
  onOpenSample: (name: string, label: string, type: 'epub' | 'pdf') => void
  onOpenFile: (file: File) => void
  onOpenSource: (id: string) => void
}

const SAMPLES = [
  { name: 'sample.epub', label: '《规训与权力》示例 EPUB', type: 'epub' as const },
  { name: 'sample_zh.pdf', label: '中文横排示例 PDF', type: 'pdf' as const },
  { name: 'vertical_jp.pdf', label: '日文竖排示例 PDF（专项验证）', type: 'pdf' as const },
]

export default function Sidebar({ sources, currentId, onOpenSample, onOpenFile, onOpenSource }: Props) {
  return (
    <aside className="side">
      <h4>示例文件</h4>
      {SAMPLES.map(s => (
        <div key={s.name} className="item" data-sample={s.name} onClick={() => onOpenSample(s.name, s.label, s.type)}>{s.label}</div>
      ))}
      <h4>书架</h4>
      {sources.length === 0 && <div className="muted">尚未导入</div>}
      {sources.map(s => (
        <div key={s.id} className={'item book' + (s.id === currentId ? ' on' : '')} data-source={s.id} onClick={() => onOpenSource(s.id)} title="点击打开">
          <span>{s.title}</span><small>{s.type}</small>
        </div>
      ))}
      <h4>导入</h4>
      <label className="item file">
        <input type="file" id="fileInput" accept=".epub,.pdf" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) onOpenFile(f); e.currentTarget.value = '' }} />
        打开本地 EPUB / PDF…
      </label>
      <div className="foot">v0.2 预览版 · 数据保存在本机数据文件夹<br />鼠标滚轮滚动阅读；选中文字后可高亮、下划线、记笔记</div>
    </aside>
  )
}
