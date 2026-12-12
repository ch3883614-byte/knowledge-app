// 提示词预设（阶段 0 最小版本）。正式版中每个预设可由用户编辑（方案 3.8 节）。
import type { ChatMessage } from './client'
import type { SelectionContext, SelKind } from '../types'

export interface PromptInput {
  selectedText: string
  chapterMemory?: string // 章节记忆（Markdown 摘要）；阶段 0 暂为空
  targetLanguage?: string
  sourceLanguage?: string // 识别出的源语言（提示用）
}

/** 「提问」按钮固定写入的问题：界面上只显示这一句，完整提示词不展示 */
export const ASK_LABEL = '解释此内容的核心意思'
const KIND_LABEL: Record<SelKind, string> = { word: '词', sentence: '句子', paragraph: '段落' }
const ASK_RULES = `【规则】
· 对词：依据【所在句子】解释这个词的释义——先确定它在这句话中的核心意思，再说明作者借它表达什么，不脱离句子泛谈词典义。全文 200 字以内（含通俗说明）。先自行评估这个词的专业性：专业性强（哲学术语、专门概念等）时，先给专业解释，紧接着用日常语言给一句通俗说明；属于常见词汇则直接解释，不必加通俗说明。
· 对句子：依据【所在段落】解释这句话的意思——它在这段里说了什么、为什么这样说、与段内其他意思如何衔接。300 字以内。
· 对段落：依据【上一段】与【下一段】解释这个段落的意思——它在上下文中承接什么、引出什么。400 字以内。`
const ASK_REQUIRE = `【要求】
· 直接给出解释。不要先评论选中的是词还是句子，不要写“是术语而非完整论述”“脱离上下文只能……”之类的说明。
· 紧扣原文，不凭空发挥；确需延伸时标注 [AI 延伸]。
· 直接成段作答，不用小标题；不要使用表格。`

const SYSTEM_BASE = '你是一位人文社科领域的阅读助手，用中文回答，表述准确、克制，避免空话。' +
  '回答中引用原文时用「」标出；若依据的是 AI 自身的延伸而非文本，请明确标注"[AI 延伸]"。' +
  '格式要求：不要使用 Markdown 表格（界面无法渲染表格，会显示成一串竖线），并列或分类信息一律用分点列表或短段落表达。'

/** 是「提问」按钮触发的（固定问题）还是用户自己输入的问题 */
export function isAutoAsk(question: string): boolean { const q = question.trim(); return !q || q === ASK_LABEL }

/** 「提问」：按选中内容的类型（词 / 句子 / 段落）带上对应的语境——词给所在句，句子给所在段，段落给上下段 */
export function askPrompt(input: PromptInput & SelectionContext, question: string): ChatMessage[] {
  if (!isAutoAsk(question)) return freeAskPrompt(input, question)
  const kind: SelKind = input.kind ?? 'sentence'
  let ctx = ''
  if (kind === 'word' && input.sentence) ctx = `\n【所在句子】「${input.sentence}」`
  else if (kind === 'sentence' && input.paragraph) ctx = `\n【所在段落】${input.paragraph}`
  else if (kind === 'paragraph') ctx = `${input.prevPara ? `\n【上一段】${input.prevPara}` : ''}${input.nextPara ? `\n【下一段】${input.nextPara}` : ''}`
  const user = `【任务】解释我选中的内容。先看【本次类型】，只按对应的规则作答。\n\n【本次类型】${KIND_LABEL[kind]}\n\n【选中内容】「${input.selectedText}」${ctx}\n\n${ASK_RULES}\n\n${ASK_REQUIRE}`
  return [{ role: 'system', content: SYSTEM_BASE }, { role: 'user', content: user }]
}

/** 用户自己输入的问题：同样带上已有的语境 */
function freeAskPrompt(input: PromptInput & SelectionContext, question: string): ChatMessage[] {
  const parts: string[] = []
  if (input.sentence && input.selectedText.replace(/\s+/g, '').length <= 60) parts.push(`【所在句子】「${input.sentence}」`)
  if (input.paragraph) parts.push(`【所在段落】${input.paragraph}`)
  if (input.prevPara) parts.push(`【上一段】${input.prevPara}`)
  if (input.nextPara) parts.push(`【下一段】${input.nextPara}`)
  if (input.chapterMemory) parts.push(`【章节记忆】${input.chapterMemory}`)
  const user = `【选中内容】\n「${input.selectedText}」${parts.length ? '\n\n' + parts.join('\n') : ''}\n\n【问题】\n${question}`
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

/** 整页对照翻译：一次翻译若干段（JSON 数组，顺序与段数必须一致）；style=plain 用于"重新翻译"：更易懂、拆短句
 *  完整性要求：模型（尤其是 JSON 模式）容易把长段落译成"前面一截 + ……"，这里明确禁止；note 用于对被截断的段落单独重译时的追加提醒 */
export function translateBatchPrompt(items: string[], target: string, source?: string, style?: 'plain', note?: string): ChatMessage[] {
  const src = source ? `（原文是${source}）` : ''
  const body = items.map((t, i) => `[${i + 1}] ${t.replace(/\s+/g, ' ')}`).join('\n') // 不截断原文；超长段落在 App 里按句界切片后分批
  const plain = style === 'plain' ? '这次请特别注重易懂：用准确、自然的现代中文，避免长难句，把复杂的句子拆成较短的句子，术语保持准确并保持一致，降低阅读门槛，但不增删内容。' : ''
  const full = '每一段都必须从头到尾完整翻译：不得省略后半部分，不得概括，不得用"……"或"..."截断，译文篇幅应与原文相当。'
  return [{ role: 'system', content: '你是严谨的学术翻译，保留术语的准确性，译文自然、克制，不增删内容。' + plain + full + '只输出 JSON，不要任何解释。' },
    { role: 'user', content: `把下面 ${items.length} 段文本${src}翻译成${target}。只输出 JSON：{"t":["第 1 段译文","第 2 段译文"]}，数组长度必须等于 ${items.length}，顺序与原文一致；段落之间不要合并。${note ?? ''}\n\n${body}` }]
}

/** 译文是否疑似被截断 / 省略：以省略号结尾（原文没有），或外文译成中文时字数少得离谱 */
export function translationLooksAbridged(srcText: string, dst: string): boolean {
  if (!dst || dst === '__err__') return false
  const endsEllipsis = /(…|\.\.\.)\s*$/.test(dst) && !/(…|\.\.\.)\s*$/.test(srcText)
  const s = srcText.replace(/\s+/g, ''), d = dst.replace(/\s+/g, '')
  const han = (s.match(/[\u3400-\u9fff]/g) ?? []).length
  if (han > s.length * 0.5) return endsEllipsis // 中文原文（译成外文时长度不可比，只看省略号）
  return endsEllipsis || (s.length > 200 && d.length < s.length * 0.1)
}

/** 整本书是不是外文书（非中文）：日 / 韩 / 俄 文字（见到就算），或拉丁字母明显多于汉字 */
export function looksForeign(text: string): boolean {
  const t = text.replace(/\s+/g, '')
  if (!t) return false
  const han = (t.match(/[\u3400-\u9fff]/g) ?? []).length
  const kana = (t.match(/[\u3040-\u30ff]/g) ?? []).length
  const hangul = (t.match(/[\uac00-\ud7af]/g) ?? []).length
  const cyrillic = (t.match(/[\u0400-\u04ff]/g) ?? []).length
  if (kana + hangul + cyrillic > 8 && kana + hangul + cyrillic > han * 0.05) return true
  const latin = (t.match(/[A-Za-z]/g) ?? []).length
  if (han + kana + hangul + cyrillic + latin < 40) return false // 几乎没有文字（图册、封面等）
  return latin > 60 && latin > han * 2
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
