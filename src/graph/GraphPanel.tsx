// 概念图谱面板：图谱 + 面包屑 + 详情 + 操作（继续展开 / 存入概念库 / 定位原文 / 放大）
import { useEffect, useState } from 'react'
import ConceptGraphView from './ConceptGraphView'
import { relationGroup, relationColor } from './layout'
import type { ConceptGraph } from '../ai/validate'

interface Props {
  graphs: ConceptGraph[]            // 展开层级栈，最后一项为当前
  selected: string | null
  onSelect: (name: string) => void
  onBack: (index: number) => void
  onExpand: (concept: string) => Promise<void>
  onSave: () => Promise<number>
  onLocate: () => void
  canLocate: boolean
  large: boolean
  onToggleLarge: () => void
  canTopic?: boolean
  onAddToTopic?: () => Promise<void>
}

export default function GraphPanel({ graphs, selected, onSelect, onBack, onExpand, onSave, onLocate, canLocate, large, onToggleLarge, canTopic, onAddToTopic }: Props) {
  const [faint, setFaint] = useState(true)
  const [hideAi, setHideAi] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const g = graphs[graphs.length - 1]
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 2600); return () => clearTimeout(t) }, [msg])
  useEffect(() => { setMsg('') }, [g])

  if (!g) return <div className="hint">选中一段正文 → 菜单里点「概念」，AI 会围绕它抽取相关概念并生成图谱。也可以在下方输入框里直接问。</div>

  const cur = selected && selected !== g.center ? g.concepts.find(c => c.name === selected) : null
  const core = !cur || selected === g.center || !selected

  return (
    <div className={'graphWrap' + (large ? ' large' : '')} id="graphWrap">
      <div className="graphBar">
        <div className="crumbs" id="graphCrumbs">
          {graphs.map((x, i) => (
            <span key={i} className="crumb">
              {i > 0 && <span className="sep">›</span>}
              <button className={i === graphs.length - 1 ? 'on' : ''} onClick={() => onBack(i)}>{x.center}</button>
            </span>
          ))}
        </div>
        <div className="gops">
          <label className="tiny"><input type="checkbox" id="tgFaint" checked={faint} onChange={e => setFaint(e.target.checked)} /> 淡连线</label>
          <label className="tiny"><input type="checkbox" id="tgHideAi" checked={hideAi} onChange={e => setHideAi(e.target.checked)} /> 只看文本</label>
          <button className="tiny" id="graphLarge" onClick={onToggleLarge}>{large ? '还原' : '放大'}</button>
        </div>
      </div>
      <div className="graphCanvas" id="graphCanvas">
        <ConceptGraphView graph={g} selected={selected} onSelect={onSelect} faint={faint} hideAi={hideAi} />
        {busy && <div className="graphBusy">正在展开「{selected}」的相关概念…</div>}
        {msg && <div className="graphMsg">{msg}</div>}
      </div>
      <div className="legend">
        <span><i style={{ background: '#7FAFD9' }} />共通 · 类比 · 例证</span>
        <span><i style={{ background: '#F08A7E' }} />对立 · 承接</span>
        <span><i style={{ background: '#A98BD6' }} />组成 · 依赖</span>
        <span><i style={{ background: '#B0B7C0' }} />相关</span>
        <span><i className="dashed" />AI 延伸</span>
      </div>
      <div className="detail" id="graphDetail">
        <h5>{core ? g.center : cur!.name}</h5>
        {core ? (
          <div className="muted">中心概念 · 牵涉 {g.concepts.length} 个相关概念。位置随机铺开，节点越大关联越多；悬停显示彩色连线，点击查看详情。</div>
        ) : (
          <>
            <div className="kv"><span className="badge" style={{ background: relationColor(cur!.relation) + '33', color: '#333' }}>{relationGroup(cur!.relation)}</span>
              {cur!.year && <span className="yr">{cur!.year}</span>}
              <span className={'prov ' + (/AI|延伸/.test(cur!.origin || '') ? 'ai' : 'lib')}>{/AI|延伸/.test(cur!.origin || '') ? 'AI 延伸' : '文本'}</span></div>
            {cur!.origin && <div className="kv">出处：{cur!.origin}</div>}
            <div className="kv muted">与「{g.center}」的关系：{cur!.relation}（强度 {cur!.strength}）</div>
          </>
        )}
        <div className="ops">
          {!core && <button id="opExpand" className="pri" disabled={busy} onClick={async () => { setBusy(true); try { await onExpand(cur!.name) } finally { setBusy(false) } }}>继续展开</button>}
          <button id="opSave" onClick={async () => { const n = await onSave(); setMsg(`已存入概念库：${n} 个新概念`) }}>存入概念库</button>
          {onAddToTopic && <button id="opTopic" title={canTopic ? '把当前中心与概念加入当前议题' : '请先在顶部选择或新建一个议题'} onClick={async () => { if (!canTopic) { setMsg('请先在顶部选择或新建一个议题'); return } await onAddToTopic(); setMsg('已把当前图谱的概念加入议题') }}>概念加入议题</button>}
          <button id="opLocate" disabled={!canLocate} onClick={onLocate}>定位原文</button>
        </div>
      </div>
    </div>
  )
}
