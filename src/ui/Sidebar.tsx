// 左栏：议题 + 书架（点击书名可重新打开；悬停可删除）+ 导入
import { useState } from 'react'
import type { Source } from '../types'

interface Props {
  sources: Source[]
  currentId: string | null
  onDelete: (id: string) => Promise<void> // 从书架删除（连同其标注）
  onOpenSource: (id: string) => void
  onPickFile: () => void
  topics: Array<{ id: string; name: string; level: number }>
  onOpenTopic: (id: string) => void
}

export default function Sidebar({ sources, currentId, onDelete, onOpenSource, onPickFile, topics, onOpenTopic }: Props) {
  const [askDel, setAskDel] = useState<string | null>(null) // 正在确认删除的书
  return (
    <aside className="side">
      <h4>议题 <small className="ai">AI 自动归类</small></h4>
      {topics.length === 0 && <div className="muted">划线、批注、收藏之后，AI 会自动建立议题并把它们归进去。</div>}
      {topics.map(t => (
        <div key={t.id} className={'item topic lv' + t.level} data-topic={t.id} onClick={() => onOpenTopic(t.id)} title={t.level > 1 ? '子议题' : '点击打开议题页'}>
          <span>{t.name}</span>
        </div>
      ))}
      <h4>书架</h4>
      {sources.length === 0 && <div className="muted">还没有书。点下方按钮，或把文件直接拖进窗口。</div>}
      {sources.map(s => (
        <div key={s.id} className={'item book' + (s.id === currentId ? ' on' : '')} data-source={s.id} onClick={() => onOpenSource(s.id)} title={s.file_path ? `点击打开\n${s.file_path}` : '点击打开'}>
          <span>{s.title}</span><small>{(s.format || s.type).toUpperCase()}</small>
          {askDel === s.id
            ? <span className="delAsk" data-del-ask onClick={e => e.stopPropagation()}>
                <button className="delYes" onClick={() => { setAskDel(null); void onDelete(s.id) }}>删除</button>
                <button className="delNo" onClick={() => setAskDel(null)}>取消</button>
              </span>
            : <button className="del" data-del={s.id} title="从书架删除" onClick={e => { e.stopPropagation(); setAskDel(s.id) }}>×</button>}
        </div>
      ))}
      <h4>导入</h4>
      <button className="item file" id="importBtn" onClick={onPickFile}>打开本地文件（EPUB / PDF / TXT / DOCX / MD）…</button>
      <div className="foot">数据只保存在本机<br />选中正文后可高亮、记笔记、提问</div>
    </aside>
  )
}
