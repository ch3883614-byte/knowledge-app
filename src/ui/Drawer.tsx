// 左侧抽屉：点左上角「个人知识系统」打开。含 收藏（按议题整体 / 按时间） 与 设置（阅读、AI 配置、关于）
import { useEffect, useState } from 'react'
import TopicTree from './TopicTree'
import { aiConfig, PROVIDERS } from '../ai/client'
import type { Topic, ClassifiedItem } from '../store/db'

export type ReaderTheme = 'white' | 'sepia' | 'green' | 'night'
export const THEMES: Array<{ id: ReaderTheme; name: string; bg: string; fg?: string }> = [
  { id: 'white', name: '纸白', bg: '#FFFFFF' },
  { id: 'sepia', name: '米色', bg: '#F6EFE2' },
  { id: 'green', name: '护眼绿', bg: '#E6EEDD' },
  { id: 'night', name: '夜间', bg: '#1E222A', fg: '#D6D9DE' },
]
export interface Settings {
  provider: string; baseUrl: string; model: string; apiKey: string
  mode: 'mock' | 'live'; theme: ReaderTheme; autoClassify: boolean; defaultFlow: 'scrolled' | 'paginated'
}
export const DEFAULT_SETTINGS: Settings = { provider: 'deepseek', baseUrl: PROVIDERS[0].baseUrl, model: PROVIDERS[0].model, apiKey: '', mode: 'mock', theme: 'white', autoClassify: true, defaultFlow: 'scrolled' }
export function loadSettings(): Settings {
  const c = aiConfig()
  return {
    provider: c.provider, baseUrl: c.baseUrl, model: c.model, apiKey: c.apiKey,
    mode: (localStorage.getItem('ks.ai.mode') as 'mock' | 'live') || 'mock',
    theme: ((localStorage.getItem('ks.theme') as ReaderTheme) || 'white'),
    autoClassify: localStorage.getItem('ks.autoclassify') !== '0',
    defaultFlow: (localStorage.getItem('ks.flow.default') as 'scrolled' | 'paginated') || 'scrolled',
  }
}

interface Props {
  open: boolean
  initialTab?: 'favorites' | 'settings'
  onClose: () => void
  topics: Topic[]
  classified: ClassifiedItem[]
  classStatus: string
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onExport: () => Promise<string>
  onLocateClassified: (it: ClassifiedItem) => void
  onMoveClassified: (it: ClassifiedItem, topicId: string) => void
  onRenameTopic: (id: string, name: string) => void
  onDeleteTopic: (id: string) => void
}

export default function Drawer(p: Props) {
  const [tab, setTab] = useState<'favorites' | 'settings'>(p.initialTab ?? 'favorites')
  const [favView, setFavView] = useState<'topic' | 'list'>('topic')
  const [testMsg, setTestMsg] = useState('')
  const [exportMsg, setExportMsg] = useState('')
  useEffect(() => { if (p.open) setTab(p.initialTab ?? 'favorites') }, [p.open, p.initialTab])
  useEffect(() => { if (!testMsg) return; const t = setTimeout(() => setTestMsg(''), 4000); return () => clearTimeout(t) }, [testMsg])
  if (!p.open) return null
  const s = p.settings
  const set = (patch: Partial<Settings>) => p.onChange(patch)
  const test = async () => {
    setTestMsg('正在连接…')
    try {
      const { streamChat } = await import('../ai/client')
      const r = await streamChat([{ role: 'user', content: '请只回复两个字：连接成功' }], { mode: 'live', apiKey: s.apiKey, baseUrl: s.baseUrl, model: s.model, onDelta: () => {} })
      setTestMsg('✓ ' + (r || '连接成功').slice(0, 40))
    } catch (e: any) { setTestMsg('✗ ' + (e.message || e)) }
  }
  return (
    <>
      <div className="drawerMask" onClick={p.onClose} />
      <aside className="drawer" id="drawer">
        <div className="drawerHead">
          <div className="dtabs">
            <button className={tab === 'favorites' ? 'on' : ''} data-drawer-tab="favorites" onClick={() => setTab('favorites')}>收藏</button>
            <button className={tab === 'settings' ? 'on' : ''} data-drawer-tab="settings" onClick={() => setTab('settings')}>设置</button>
          </div>
          <button className="dclose" id="drawerClose" onClick={p.onClose} title="关闭（Esc）">×</button>
        </div>
        <div className="drawerBody">
          {tab === 'favorites' && (
            <div id="drawerFavorites">
              <div className="favViewToggle">
                <button className={favView === 'topic' ? 'on' : ''} data-fav-view="topic" onClick={() => setFavView('topic')}>按议题整体</button>
                <button className={favView === 'list' ? 'on' : ''} data-fav-view="list" onClick={() => setFavView('list')}>按时间列表</button>
              </div>
              {favView === 'topic' && (
                <TopicTree topics={p.topics} items={p.classified} status={p.classStatus}
                  onLocate={p.onLocateClassified} onMove={p.onMoveClassified} onRename={p.onRenameTopic} onDelete={p.onDeleteTopic} />
              )}
              {favView === 'list' && (<div className="notes" id="timelineList">
                <div className="hint">全部划线、下划线、批注与笔记，按时间倒序；点击文字定位到原文。</div>
                {[...p.classified].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).map(it => (
                  <div key={it.id} className={'anno' + (it.kind === 'favorite' ? ' fav' : '')} data-item={it.id}>
                    <div className="annoHead"><span className={'badge ' + (it.kind === 'favorite' ? 'fav' : '')}>{it.label}</span><span className="srcTitle" title={it.source_title}>{it.source_title ? (it.source_title.startsWith('《') ? it.source_title : `《${it.source_title}》`) : ''}</span><span className="when">{(it.created_at || '').slice(0, 10)}</span>{it.topic_path && <span className="topicPath" title="所属议题">{it.topic_path}</span>}</div>
                    <div className="excerpt" onClick={() => p.onLocateClassified(it)}>{it.text}</div>
                    {it.note && <div className="tnote">我的笔记：{it.note}</div>}
                  </div>
                ))}
                {p.classified.length === 0 && <div className="muted">还没有划线或笔记</div>}
              </div>)}
            </div>
          )}
          {tab === 'settings' && (
            <div className="settings" id="settingsTab">
              <h5>阅读</h5>
              <div className="setRow"><label>阅读背景</label>
                <div className="swatches" id="themeSwatches">
                  {THEMES.map(t => <button key={t.id} className={'swatch ' + (s.theme === t.id ? 'on' : '')} data-theme={t.id} title={t.name} style={{ background: t.bg, color: t.fg || '#333' }} onClick={() => set({ theme: t.id })}>{t.name}</button>)}
                </div>
              </div>
              <div className="setRow"><label>默认阅读模式</label>
                <select value={s.defaultFlow} onChange={e => set({ defaultFlow: e.target.value as Settings['defaultFlow'] })}><option value="scrolled">滚动</option><option value="paginated">翻页</option></select>
              </div>
              <div className="setRow"><label>自动归类到议题</label>
                <select value={s.autoClassify ? '1' : '0'} onChange={e => set({ autoClassify: e.target.value === '1' })}><option value="1">开启（划线 / 收藏后由 AI 归类）</option><option value="0">关闭</option></select>
              </div>

              <h5>AI 配置</h5>
              <div className="setRow"><label>服务商</label>
                <select id="aiProvider" value={s.provider} onChange={e => { const pr = PROVIDERS.find(x => x.id === e.target.value)!; set({ provider: pr.id, baseUrl: pr.baseUrl, model: pr.model }) }}>
                  {PROVIDERS.map(pr => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </div>
              <div className="setRow"><label>接口地址</label><input id="aiBaseUrl" value={s.baseUrl} placeholder="https://…" onChange={e => set({ baseUrl: e.target.value })} /></div>
              <div className="setRow"><label>模型</label><input id="aiModel" value={s.model} placeholder="模型名" onChange={e => set({ model: e.target.value })} /></div>
              <div className="setRow"><label>API 密钥</label><input id="aiKey" type="password" value={s.apiKey} placeholder="只保存在本机" onChange={e => set({ apiKey: e.target.value.trim() })} /></div>
              <div className="setRow"><label>调用方式</label>
                <select id="aiMode" value={s.mode} onChange={e => set({ mode: e.target.value as Settings['mode'] })}><option value="mock">模拟（不联网、不消耗额度）</option><option value="live">真实调用</option></select>
              </div>
              <div className="setRow"><label></label><button className="tiny" id="aiTest" onClick={test}>测试连接</button>{testMsg && <span className="testMsg">{testMsg}</span>}</div>
              <div className="muted">豆包、智谱等均兼容 OpenAI 接口，填好地址与密钥即可切换；密钥只存于本机。</div>

              <h5>数据</h5>
              <div className="setRow"><label>导出</label>
                <div>
                  <button className="tiny" id="exportBtn" onClick={async () => { setExportMsg('正在生成…'); try { setExportMsg('✓ ' + await p.onExport()) } catch (e: any) { setExportMsg('✗ ' + (e.message || e)) } }}>导出全部为 Markdown + JSON</button>
                  {exportMsg && <div className="testMsg" id="exportMsg">{exportMsg}</div>}
                </div>
              </div>
              <div className="muted">按议题树整理你的划线、批注、笔记，附问答记录、概念库与书目；Obsidian / Logseq 可直接打开。</div>

              <h5>关于</h5>
              <div className="muted">AI Reading Assistant · 预览版。所有数据（书籍信息、划线、笔记、收藏、概念、议题）保存在本机数据文件夹，可导出。</div>
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
