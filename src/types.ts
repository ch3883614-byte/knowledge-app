// 全局类型与数据模型（与方案文档第 5 章对应，阶段 0 只实现最小字段）
export type SourceType = 'epub' | 'pdf' | 'note' | 'transcript' | 'web'

export interface Source {
  id: string
  type: SourceType
  title: string
  language: string
  file_path: string | null
  imported_at: string
}

export type AnchorType = 'cfi' | 'page' | 'timestamp' | 'note'

export interface Anchor {
  id: string
  source_id: string
  anchor_type: AnchorType
  value: string // EPUB 的 CFI、PDF 的页码与坐标、逐字稿时间戳
  text_excerpt: string
  created_at: string
}

export interface QARecord {
  id: string
  anchor_id: string | null
  question: string
  answer: string
  model: string
  mode: 'mock' | 'live'
  created_at: string
}

export interface ExtractionRecord {
  id: string
  anchor_id: string | null
  kind: 'concepts' | 'summary' | 'translation'
  json: string
  created_at: string
}

export interface SelectionInfo {
  text: string
  anchor: { anchor_type: AnchorType; value: string }
  menuX: number
  menuY: number
}

export type AiMode = 'mock' | 'live'
