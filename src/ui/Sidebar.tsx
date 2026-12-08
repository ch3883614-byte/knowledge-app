// 左栏：示例文件 + 书架（点击书名可重新打开）+ 导入
import type { Source } from '../types'

interface Props {
  sources: Source[]
  currentId: string | null
  onOpenSample: (name: string, label: string, type: 'epub' | 'pdf') => void
  onOpenFile: (file: File) => void
  onOpenSource: (id: string) => void
  onPickFile: () => void
  topics: Array<{ id: string; name: string; level: number }>
  onOpenTopic: (id: string) => void
}

const SAMPLES = [
  { name: 'sample.epub', label: '《规训与权力》示例 EPUB', type: 'epub' as const },
  { name: 'sample_zh.pdf', label: '中文横排示例 PDF', type: 'pdf' as const },
  { name: 'vertical_jp.pdf', label: '日文竖排示例 PDF（专项验证）', type: 'pdf' as const },
  { name: 'sample_en.pdf', label: 'English sample PDF（翻译方向测试）', type: 'pdf' as const },
  { name: 'sample_multi.pdf', label: '多页示例 PDF（翻页验证）', type: 'pdf' as const },
  { name: 'sample.txt', label: 'TXT 示例（自动转 EPUB，按章节拆分）', type: 'epub' as const },
  { name: 'sample_gbk.txt', label: 'GBK 编码 TXT（旧版记事本常见）', type: 'epub' as const },
  { name: 'sample.docx', label: 'Word 示例 DOCX（标题 / 粗体 / 表格 / 图片）', type: 'epub' as const },
]

export default function Sidebar({ sources, currentId, onOpenSample, onOpenFile, onOpenSource, onPickFile, topics, onOpenTopic }: Props) {
  return (
    <aside className="side">
      <h4>议题 <small className="ai">AI 自动归类</small></h4>
      {topics.length === 0 && <div className="muted">划线、批注、收藏之后，AI 会自动建立议题并把它们归进去。</div>}
      {topics.map(t => (
        <div key={t.id} className={'item topic lv' + t.level} data-topic={t.id} onClick={() => onOpenTopic(t.id)} title={t.level > 1 ? '子议题' : '点击打开议题页'}>
          <span>{t.name}</span>
        </div>
      ))}
      <h4>示例文件</h4>
      {SAMPLES.map(s => (
        <div key={s.name} className="item" data-sample={s.name} onClick={() => onOpenSample(s.name, s.label, s.type)}>{s.label}</div>
      ))}
      <h4>书架</h4>
      {sources.length === 0 && <div className="muted">尚未导入</div>}
      {sources.map(s => (
        <div key={s.id} className={'item book' + (s.id === currentId ? ' on' : '')} data-source={s.id} onClick={() => onOpenSource(s.id)} title={s.file_path ? `点击打开\n${s.file_path}` : '点击打开'}>
          <span>{s.title}</span><small>{(s.format || s.type).toUpperCase()}</small>
        </div>
      ))}
      <h4>导入</h4>
      <button className="item file" id="importBtn" onClick={onPickFile}>打开本地文件（EPUB / PDF / TXT / DOCX / MD）…</button>
      <div className="foot">v0.3 预览版 · 数据保存在本机数据文件夹<br />鼠标滚轮滚动阅读；选中文字后可高亮、下划线、记笔记、收藏</div>
    </aside>
  )
}
