// 提示词预设（阶段 0 最小版本）。正式版中每个预设可由用户编辑（方案 3.8 节）。
import type { ChatMessage } from './client'

export interface PromptInput {
  selectedText: string
  chapterMemory?: string // 章节记忆（Markdown 摘要）；阶段 0 暂为空
  contextExcerpt?: string // 前后若干段，设上限
  targetLanguage?: string
  sourceLanguage?: string // 识别出的源语言（提示用）
}

const SYSTEM_BASE = '你是一位人文社科领域的阅读助手，用中文回答，表述准确、克制，避免空话。' +
  '回答中引用原文时用「」标出；若依据的是 AI 自身的延伸而非文本，请明确标注"[AI 延伸]"。' +
  '格式要求：不要使用 Markdown 表格（界面无法渲染表格，会显示成一串竖线），并列或分类信息一律用分点列表或短段落表达。'

export function askPrompt(input: PromptInput, question: string): ChatMessage[] {
  const user = `【选中文本】\n「${input.selectedText}」\n\n【前后文（节选）】\n${input.contextExcerpt ?? '（无）'}\n\n【章节记忆】\n${input.chapterMemory ?? '（暂无）'}\n\n【问题】\n${question}`
  return [{ role: 'system', content: SYSTEM_BASE }, { role: 'user', content: user }]
}

export function summaryPrompt(input: PromptInput): ChatMessage[] {
  return [{ role: 'system', content: SYSTEM_BASE },
    { role: 'user', content: `请为以下文本写摘要：先一句话概要，再列 3 个要点。\n\n「${input.selectedText}」` }]
}

export function translatePrompt(input: PromptInput): ChatMessage[] {
  const src = input.sourceLanguage ? `（这是${input.sourceLanguage}文本）` : ''
  return [{ role: 'system', content: '你是严谨的学术翻译，保留术语的准确性，只输出译文，不要解释。' },
    { role: 'user', content: `请将以下文本${src}翻译成${input.targetLanguage ?? '中文'}，只输出译文：\n\n「${input.selectedText}」` }]
}

export type TranslatePref = 'auto' | '中文' | '英文'

/** 整页对照翻译：一次翻译若干段（JSON 数组，顺序与段数必须一致）；style=plain 用于"重新翻译"：更易懂、拆短句 */
export function translateBatchPrompt(items: string[], target: string, source?: string, style?: 'plain'): ChatMessage[] {
  const src = source ? `（原文是${source}）` : ''
  const body = items.map((t, i) => `[${i + 1}] ${t.replace(/\s+/g, ' ').slice(0, 4000)}`).join('\n')
  const plain = style === 'plain' ? '这次请特别注重易懂：用准确、自然的现代中文，避免长难句，把复杂的句子拆成较短的句子，术语保持准确并保持一致，降低阅读门槛，但不增删内容。' : ''
  return [{ role: 'system', content: '你是严谨的学术翻译，保留术语的准确性，译文自然、克制，不增删内容。' + plain + '只输出 JSON，不要任何解释。' },
    { role: 'user', content: `把下面 ${items.length} 段文本${src}翻译成${target}。只输出 JSON：{"t":["第 1 段译文","第 2 段译文"]}，数组长度必须等于 ${items.length}，顺序与原文一致；段落之间不要合并。\n\n${body}` }]
}

/** 识别文字系统：中文 / 日文 / 韩文 / 俄文 / 拉丁字母 / 其他 */
export function detectScript(text: string): 'zh' | 'ja' | 'ko' | 'ru' | 'latin' | 'other' {
  const t = text.replace(/\s+/g, '')
  if (/[\u3040-\u30ff]/.test(t)) return 'ja'                       // 假名 → 日文
  if (/[\uac00-\ud7af]/.test(t)) return 'ko'                       // 谚文 → 韩文
  if (/[\u0400-\u04ff]/.test(t)) return 'ru'                       // 西里尔 → 俄文等
  if (/[\u3400-\u9fff]/.test(t)) return 'zh'                       // 仅汉字 → 中文
  if (/[A-Za-z]/.test(t)) return 'latin'                           // 拉丁字母 → 英/德/法/西等
  return 'other'
}
const SCRIPT_LABEL: Record<string, string> = { zh: '中文', ja: '日文', ko: '韩文', ru: '俄文', latin: '外文', other: '外文' }

/**
 * 翻译方向：
 * - 自动：中文 → 英文；其他任何语言（日/德/法/俄/韩…）→ 中文
 * - 手动指定：一律译成所选语言
 */
export function translationTargetFor(text: string, pref: TranslatePref = 'auto'): { target: string; source: string } {
  const script = detectScript(text)
  const source = SCRIPT_LABEL[script]
  if (pref && pref !== 'auto') return { target: pref, source }
  return script === 'zh' ? { target: '英文', source } : { target: '中文', source }
}

/** 议题页：跨材料提问。上下文是议题中积累的摘句 / 笔记 / 概念 / 问答，每块带来源 */
export interface ContextBlock { kind: string; source: string; text: string }
export function topicAskPrompt(question: string, blocks: ContextBlock[]): ChatMessage[] {
  const ctx = blocks.map((b, i) => `[${i + 1}]（${b.kind} · 来源：${b.source}）\n${b.text.slice(0, 600)}`).join('\n\n')
  const total = Math.min(ctx.length, 7000)
  return [{ role: 'system', content: '你是一位帮助读者把多份材料放在一起思考的助手，用中文回答。不要使用 Markdown 表格（界面无法渲染），并列信息用分点列表。只能依据下面给出的材料作答；每个要点末尾用 [来源：书名或材料名] 标注依据，综合多处时列出多个来源；若某处是你自己的延伸而非材料所示，必须标注 [AI 延伸]。材料之间若存在分歧，请明确指出分歧所在。' },
    { role: 'user', content: `以下是我在议题「材料」下积累的内容：\n\n${ctx.slice(0, total)}\n\n请回答：${question}` }]
}

export function extractPrompt(input: PromptInput): ChatMessage[] {
  return [{ role: 'system', content: '你是概念抽取器。只输出 JSON，不要任何解释。' },
    { role: 'user', content: `只输出 JSON。下面这段文字最核心的概念是什么？center 填这个核心概念的中文名（不超过 8 个字，不要照抄原文）。然后围绕它抽取理论上能牵涉的相关概念，字段：center（字符串）、concepts（数组，每项含 name 中文、year、relation（共通/组成/承接/依赖/对立/类比/例证/相关）、strength 1-5、origin）。关联包括近义概念、逻辑相关概念、同领域常一起使用的词、提出者与代表人物；一律使用中文，不要外文；数量由逻辑上能牵涉多少而定，5 到 30 个。\n\n「${input.selectedText}」` }]
}

/** 以某个概念为中心继续展开一层 */
export function extractAroundPrompt(concept: string): ChatMessage[] {
  return [{ role: 'system', content: '你是概念抽取器。只输出 JSON，不要任何解释。' },
    { role: 'user', content: `只输出 JSON。以「${concept}」为中心（center 填「${concept}」），抽取它在理论上能够牵涉的相关概念，字段：center（字符串）、concepts（数组，每项含 name 中文、year、relation（共通/组成/承接/依赖/对立/类比/例证/相关）、strength 1-5、origin）。关联包括近义概念、逻辑相关概念、同领域常一起使用的词、提出者与代表人物；一律使用中文，不要外文；数量由逻辑上能牵涉多少而定，5 到 30 个。` }]
}
