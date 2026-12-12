// AI 调用层：统一入口。三种传输方式自动选择：
//  1) Tauri 环境：经 Rust 侧代理（密钥不出本机，不受浏览器跨域限制）
//  2) 浏览器 + 已填密钥：直接调用 DeepSeek（OpenAI 兼容协议，SSE 流式）
//  3) 无密钥 / mock 模式：本地模拟流式输出，用于开发与测试
import type { AiMode } from '../types'

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export interface StreamOptions {
  mode: AiMode
  apiKey?: string
  baseUrl?: string
  model: string
  json?: boolean
  signal?: AbortSignal
  onDelta: (text: string) => void
}

export const DEFAULT_MODEL = 'deepseek-chat'
/** 可切换的 AI 服务商（均为 OpenAI 兼容接口） */
export const PROVIDERS: Array<{ id: string; name: string; baseUrl: string; model: string }> = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { id: 'doubao', name: '豆包（火山方舟）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-lite-32k' },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', model: '' },
]
export interface AiConfig { provider: string; baseUrl: string; model: string; apiKey: string }
/** 读取当前 AI 配置（设置页可改，存于本机） */
export function aiConfig(): AiConfig {
  const provider = localStorage.getItem('ks.ai.provider') || 'deepseek'
  const preset = PROVIDERS.find(p => p.id === provider) ?? PROVIDERS[0]
  return { provider, baseUrl: (localStorage.getItem('ks.ai.base') || preset.baseUrl).replace(/\/+$/, ''), model: localStorage.getItem('ks.ai.model') || preset.model, apiKey: localStorage.getItem('ks.ai.key') ?? '' }
}
export function currentModel(): string { return aiConfig().model }

export function detectMode(): AiMode {
  const saved = localStorage.getItem('ks.ai.mode')
  if (saved === 'live' || saved === 'mock') return saved
  return 'mock'
}

export async function streamChat(messages: ChatMessage[], opt: StreamOptions): Promise<string> {
  if (opt.signal?.aborted) throw new DOMException('aborted', 'AbortError')
  ;(window as any).__lastChat = messages // 测试用：最近一次发给模型的消息
  { const log = ((window as any).__chatLog ??= [] as any[]); log.push(messages); if (log.length > 40) log.splice(0, log.length - 40) } // 测试用：最近若干次调用
  if (opt.mode === 'mock') return mockStream(messages, opt)
  if (window.__TAURI_INTERNALS__) return tauriStream(messages, opt)
  return directStream(messages, opt)
}

/* ---------- 1. Tauri 代理 ---------- */
async function tauriStream(messages: ChatMessage[], opt: StreamOptions) {
  const { invoke, Channel } = await import('@tauri-apps/api/core')
  let full = ''
  const ch = new Channel<string | { text: string }>()
  ch.onmessage = (m) => { const delta = typeof m === 'string' ? m : (m?.text ?? ''); full += delta; opt.onDelta(delta) }
  const result = await invoke<string>('ask_deepseek', {
    apiKey: opt.apiKey ?? '', baseUrl: opt.baseUrl || 'https://api.deepseek.com', model: opt.model, messages, json: !!opt.json, onDelta: ch,
  })
  return result || full
}

/* ---------- 2. 浏览器直连 ---------- */
async function directStream(messages: ChatMessage[], opt: StreamOptions) {
  if (!opt.apiKey) throw new Error('未填写 API 密钥（点左上角「AI Reading Assistant」→ 设置 → AI 配置）')
  const body: Record<string, unknown> = { model: opt.model, messages, stream: true }
  if (opt.json) body.response_format = { type: 'json_object' }
  const res = await fetch(`${opt.baseUrl || 'https://api.deepseek.com'}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opt.apiKey}` },
    body: JSON.stringify(body),
    signal: opt.signal,
  })
  if (!res.ok || !res.body) throw new Error(`AI 请求失败：HTTP ${res.status} ${await res.text().catch(() => '')}`)
  return readSse(res.body, opt.onDelta)
}

export async function readSse(body: ReadableStream<Uint8Array>, onDelta: (t: string) => void): Promise<string> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = '', full = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') return full
      try {
        const json = JSON.parse(payload)
        const delta = json.choices?.[0]?.delta?.content
        if (delta) { full += delta; onDelta(delta) }
      } catch { /* 忽略无法解析的行 */ }
    }
  }
  return full
}

/* ---------- 3. 本地模拟 ---------- */
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function mockAnswerFor(messages: ChatMessage[]): string {
  const last = [...messages].reverse().find(m => m.role === 'user')?.content ?? ''
  if (last.includes('待归类条目')) {
    // 模拟归类：按关键词给出层级议题
    const rules: Array<[RegExp, string[]]> = [
      [/拉康|无意识|欲望|凝视|镜像|实在界|象征界|想象界|大他者/, ['精神分析', '拉康派']],
      [/比昂|容器|α功能|容纳/, ['精神分析', '比昂派']],
      [/弗洛伊德|释梦|驱力|俄狄浦斯/, ['精神分析', '弗洛伊德']],
      [/女性|性别|父权|生育|身体政治|母职/, ['女性主义']],
      [/宗教|神圣|信仰|教会|神学|祭祀/, ['宗教哲学']],
      [/权力|规训|惩罚|监视|全景|正常化|酷刑/, ['政治哲学', '规训与权力']],
      [/绩效|功绩|自我剥削|倦怠/, ['批判理论', '绩效社会']],
      [/资本|劳动|商品|剩余价值|异化/, ['政治经济学']],
    ]
    const items: string[] = []
    const re = /^\[(\d+)\]（来源：([^）]*)）(.*)$/gm
    let m: RegExpExecArray | null
    while ((m = re.exec(last))) items[Number(m[1]) - 1] = m[3]
    const out = items.map((t, i) => {
      const hit = rules.find(([r]) => r.test(t || ''))
      return { n: i + 1, topic: hit ? hit[1] : ['泛读与杂记'], reason: '关键词匹配（模拟）' }
    }).filter(x => !Number.isNaN(x.n))
    return JSON.stringify({ items: out })
  }
  if (last.includes('以下是我在议题')) {
    const src = ((last.match(/来源：([^）\n]+)/) || [])[1] || '材料').trim()
    return `综合这些材料，可以把分歧归为三点：\n\n1. **"正常"作为权力的杠杆**：福柯把可测量的标准视为规训的核心，而不是补充 [来源：${src}]；\n2. **从外在规训到自我驱动**：韩炳哲认为绩效主体把外部命令内化为自愿的自我优化，这是对福柯的承接与修正 [AI 延伸]；\n3. **共同点**：两者都把权力理解为对身体的安排，而非自上而下的禁止 [来源：${src}]。\n\n（模拟回答 · 正式版会按材料逐条标注来源）`
  }
  if (last.includes('只输出 JSON')) {
    if (last.includes('数组长度必须等于')) {
      const items = [...last.matchAll(/^\[(\d+)\] (.+)$/gm)].map(m => m[2])
      const retry = last.includes('上次的译文不完整') // 模拟"译文被截断"：含"截断测试"的段落第一次只给前半截，应用追加提醒重译后才给全文
      return JSON.stringify({ t: items.map(x => !retry && x.includes('截断测试') ? '[译文] 前半部分……' : '[译文] ' + x) })
    }
    const quoted = (last.match(/「(.+?)」/) || [])[1] ?? '选中文本'
    const center = last.includes('最核心的概念') ? '规训权力' : quoted
    const alt = !last.includes('最核心的概念') && quoted !== '规训权力'
    return JSON.stringify({
      center,
      concepts: alt ? [
        { name: '可见性', year: '1975', relation: '组成', strength: 4, origin: '福柯《规训与惩罚》' },
        { name: '不对称的监视', year: '1975', relation: '例证', strength: 5, origin: '福柯《规训与惩罚》' },
        { name: '空间安排', year: '1975', relation: '共通', strength: 3, origin: '福柯《规训与惩罚》' },
        { name: '自我规训', year: '1975', relation: '依赖', strength: 4, origin: 'AI 延伸' },
        { name: '检查与档案', year: '1975', relation: '组成', strength: 4, origin: '福柯《规训与惩罚》' },
        { name: `${center}的批评者`, year: '1990', relation: '对立', strength: 3, origin: 'AI 延伸' },
        { name: `${center}的当代形态`, year: '2020', relation: '承接', strength: 3, origin: 'AI 延伸' },
      ] : [
        { name: '规训权力', year: '1975', relation: '共通', strength: 5, origin: '福柯《规训与惩罚》' },
        { name: '全景敞视主义', year: '1975', relation: '组成', strength: 5, origin: '福柯《规训与惩罚》' },
        { name: '规范化裁决', year: '1975', relation: '组成', strength: 5, origin: '福柯《规训与惩罚》' },
        { name: '治理术', year: '1978', relation: '承接', strength: 4, origin: '福柯法兰西学院讲稿' },
        { name: '绩效主体', year: '2010', relation: '对立', strength: 3, origin: '韩炳哲《倦怠社会》' },
        { name: '注意力经济', year: '2017', relation: '类比', strength: 2, origin: 'AI 延伸' },
      ],
    }, null, 2)
  }
  if (last.includes('翻译成中文')) return '福柯把这套技术的总和称为"规训权力"。它的杠杆不再是令人畏惧的酷刑，而是"正常"：一套可以测量的标准，用来衡量每一个身体，让偏离标准的人自动显形。'
  if (last.includes('翻译成英文')) return 'Foucault calls the sum of these techniques "disciplinary power". Its lever is no longer the terrifying spectacle of punishment, but "normality": a set of measurable standards against which every body is judged, so that those who deviate become visible on their own.'
  if (last.startsWith('请为以下文本写摘要')) return '概要：本段界定"规训权力"——以"正常"为杠杆、以时间表与考核为载体的一整套微观权力技术。\n要点：\n1. 公开酷刑退场，安静的技术（时间表、操练、考核、档案）登场；\n2. 权力的杠杆从畏惧转向"正常"与可测量的标准；\n3. 权力不再需要时时在场，它被写进课表、平面图与名次等日常装置。'
  return '（模拟回答）你选中的这段文字，核心在于把权力从"施加于身体的暴力"重新描述为**安排身体的技术**：时间表、操练、考核、档案并不压制人，而是把人组织成可比较、可打分、可改进的对象。\n\n这正是**规训权力**区别于主权权力之处——后者"让人死或让人活"，前者"让人变得驯顺而有用来"。\n\n可以继续追问：\n- 这套技术与今天的算法管理有什么连续性？\n- 它与**绩效主体**的自我剥削是同一件事吗？[来源：当前章节 · 模拟]'
}

async function mockStream(messages: ChatMessage[], opt: StreamOptions): Promise<string> {
  const full = mockAnswerFor(messages)
  const t0 = performance.now()
  for (let i = 0; i < full.length; i += 3) {
    if (opt.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const delta = full.slice(i, i + 3)
    opt.onDelta(delta)
    await sleep(12)
  }
  return full
}
