// 左栏：示例文件 + 书架（点击书名可重新打开）+ 导入
import type { Source } from '../types'

interface Props {
  sources: Source[]
  currentId: string | null
  onOpenSample: (name: string, label: string, type: 'epub' | 'pdf') => void
  onOpenFile: (file: File) => void
  onOpenSource: (id: string) => void
  onPickFile: () => void
  topics: Array<{ id: string; name: string }>
  currentTopicId: string | null
  onOpenTopic: (id: string) => void
  onCreateTopic: (name: string) => void
}

const SAMPLES = [
  { name: 'sample.epub', label: '《规训与权力》示例 EPUB', type: 'epub' as const },
  { name: 'sample_zh.pdf', label: '中文横排示例 PDF', type: 'pdf' as const },
  { name: 'vertical_jp.pdf', label: '日文竖排示例 PDF（专项验证）', type: 'pdf' as const },
  { name: 'sample_en.pdf', label: 'English sample PDF（翻译方向测试）', type: 'pdf' as const },
  { name: 'sample_multi.pdf', label: '多页示例 PDF（翻页验证）', type: 'pdf' as const },
]

export default function Sidebar({ sources, currentId, onOpenSample, onOpenFile, onOpenSource, onPickFile, topics, currentTopicId, onOpenTopic, onCreateTopic }: Props) {
  return (
    <aside className="side">
      <h4>议题</h4>
      {topics.length === 0 && <div className="muted">还没有议题。在下面输入一个名字开始。</div>}
      {topics.map(t => (
        <div key={t.id} className={'item topic' + (t.id === currentTopicId ? ' on' : '')} data-topic={t.id} onClick={() => onOpenTopic(t.id)} title="点击打开议题页">
          <span>{t.name}</span>
        </div>
      ))}
      <input id="newTopic" className="newTopic" placeholder="新建议题…（回车）" onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) { onCreateTopic((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).value = '' } }} />
      <h4>示例文件</h4>
      {SAMPLES.map(s => (
        <div key={s.name} className="item" data-sample={s.name} onClick={() => onOpenSample(s.name, s.label, s.type)}>{s.label}</div>
      ))}
      <h4>书架</h4>
      {sources.length === 0 && <div className="muted">尚未导入</div>}
      {sources.map(s => (
        <div key={s.id} className={'item book' + (s.id === currentId ? ' on' : '')} data-source={s.id} onClick={() => onOpenSource(s.id)} title={s.file_path ? `点击打开\n${s.file_path}` : '点击打开'}>
          <span>{s.title}</span><small>{s.type}</small>
        </div>
      ))}
      <h4>导入</h4>
      <button className="item file" id="importBtn" onClick={onPickFile}>打开本地 EPUB / PDF…</button>
      <div className="foot">v0.3 预览版 · 数据保存在本机数据文件夹<br />鼠标滚轮滚动阅读；选中文字后可高亮、下划线、记笔记、收藏</div>
    </aside>
  )
}
