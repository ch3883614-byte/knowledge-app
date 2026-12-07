// 提示词预设（阶段 0 最小版本）。正式版中每个预设可由用户编辑（方案 3.8 节）。
import type { ChatMessage } from './client'

export interface PromptInput {
  selectedText: string
  chapterMemory?: string // 章节记忆（Markdown 摘要）；阶段 0 暂为空
  contextExcerpt?: string // 前后若干段，设上限
  targetLanguage?: string
}

const SYSTEM_BASE = '你是一位人文社科领域的阅读助手，用中文回答，表述准确、克制，避免空话。' +
  '回答中引用原文时用「」标出；若依据的是 AI 自身的延伸而非文本，请明确标注"[AI 延伸]"。'

export function askPrompt(input: PromptInput, question: string): ChatMessage[] {
  const user = `【选中文本】\n「${input.selectedText}」\n\n【前后文（节选）】\n${input.contextExcerpt ?? '（无）'}\n\n【章节记忆】\n${input.chapterMemory ?? '（暂无）'}\n\n【问题】\n${question}`
  return [{ role: 'system', content: SYSTEM_BASE }, { role: 'user', content: user }]
}

export function summaryPrompt(input: PromptInput): ChatMessage[] {
  return [{ role: 'system', content: SYSTEM_BASE },
    { role: 'user', content: `请为以下文本写摘要：先一句话概要，再列 3 个要点。\n\n「${input.selectedText}」` }]
}

export function translatePrompt(input: PromptInput): ChatMessage[] {
  return [{ role: 'system', content: '你是严谨的学术翻译，保留术语的准确性，只输出译文，不要解释。' },
    { role: 'user', content: `将以下文本翻译成${input.targetLanguage ?? '中文'}，只输出译文：\n\n「${input.selectedText}」` }]
}

/** 翻译方向：含中日韩文字 → 译成英文；否则 → 译成中文 */
export function translationTargetFor(text: string): string {
  return /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text) ? '英文' : '中文'
}

export function extractPrompt(input: PromptInput): ChatMessage[] {
  return [{ role: 'system', content: '你是概念抽取器。只输出 JSON，不要任何解释。' },
    { role: 'user', content: `只输出 JSON。围绕「${input.selectedText}」抽取相关概念，字段：center（字符串）、concepts（数组，每项含 name 中文、year、relation（共通/组成/承接/依赖/对立/类比/例证/相关）、strength 1-5、origin）。关联包括近义概念、逻辑相关概念、同领域常一起使用的词；一律使用中文，不要外文；数量由逻辑上能牵涉多少而定，5 到 30 个。` }]
}
