// AI 自动归类：把划线 / 下划线 / 批注 / 收藏批量交给模型，归入层级议题（1–3 级），议题树由模型维护
import { streamChat } from './client'
import { listTopics, pendingClassification, ensureTopicPath, setTopicFor } from '../store/db'
import type { ChatMessage } from './client'

export interface ClassifyItem { kind: 'annotation' | 'favorite'; id: string; text: string; source: string }

export function classifyPrompt(items: ClassifyItem[], tree: string): ChatMessage[] {
  return [
    { role: 'system', content: '你是人文社科领域的文献归类助手。读者把书里的划线、笔记、收藏交给你自动归类。你维护一套层级议题（1 到 3 级，中文，名词短语）：顶级议题要稳定、宽泛（例如 女性主义、宗教哲学、精神分析、技术批判、政治哲学、政治经济学…）；只有当某个议题下的内容明显可以按作者 / 流派 / 阶段 / 观点细分时，才给出二级或三级（例如 精神分析 → 拉康派 / 比昂派；女性主义 → 第二波 / 生态女性主义）。优先把条目归入已有议题，确有必要再新建。只输出 JSON，不要解释。' },
    { role: 'user', content: `现有议题树：\n${tree || '（尚无议题，由你建立顶级议题）'}\n\n待归类条目：\n${items.map((it, i) => `[${i + 1}]（来源：${it.source || '未知'}）${it.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}\n\n输出 JSON：{"items":[{"n":1,"topic":["精神分析","拉康派"],"reason":"一句话依据"}]}。每一条都必须给出 topic（1 到 3 级中文名词短语）。` },
  ]
}

export function parseClassification(raw: string, items: ClassifyItem[]): Array<{ kind: 'annotation' | 'favorite'; id: string; topic: string[] }> {
  const text = raw.trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '')
  const obj = JSON.parse(text)
  const arr: any[] = Array.isArray(obj?.items) ? obj.items : Array.isArray(obj) ? obj : []
  const out: Array<{ kind: 'annotation' | 'favorite'; id: string; topic: string[] }> = []
  for (const r of arr) {
    const n = Number(r?.n ?? r?.index)
    const it = items[n - 1]; if (!it) continue
    const topic = (Array.isArray(r?.topic) ? r.topic : typeof r?.topic === 'string' ? [r.topic] : []).map((s: string) => String(s).trim()).filter(Boolean).slice(0, 3)
    out.push({ kind: it.kind, id: it.id, topic: topic.length ? topic : ['未分类'] })
  }
  return out
}

/** 归类所有待处理条目（分批），返回归类条数 */
export async function classifyPending(opts: { mode: 'mock' | 'live'; apiKey: string; model: string; onProgress?: (n: number) => void }): Promise<number> {
  let done = 0
  for (let round = 0; round < 4; round++) {
    const items = await pendingClassification(15)
    if (!items.length) break
    opts.onProgress?.(items.length)
    const topics = await listTopics()
    const tree = topics.map(t => '  '.repeat(Math.max(0, t.level - 1)) + '- ' + t.name).join('\n')
    const raw = await streamChat(classifyPrompt(items, tree), { mode: opts.mode, apiKey: opts.apiKey, model: opts.model, json: true, onDelta: () => {} })
    const result = parseClassification(raw, items)
    for (const r of result) { const id = await ensureTopicPath(r.topic); await setTopicFor(r.kind, r.id, id) }
    done += result.length
    if (result.length === 0) break
  }
  return done
}
