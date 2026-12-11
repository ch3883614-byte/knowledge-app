// 全局类型与数据模型（与方案文档第 5 章对应，阶段 0 只实现最小字段）
export type SourceType = 'epub' | 'pdf' | 'note' | 'transcript' | 'web'

export interface Source {
  id: string
  type: SourceType
  title: string
  language: string
  file_path: string | null
  imported_at: string
  format?: string // 原始格式：epub / pdf / txt / docx / md（txt 等已转为 epub 打开）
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

export type SelKind = 'word' | 'sentence' | 'paragraph'
/** 选中内容的语境：提问时连同选区一并发给 AI（所在句 / 所在段 / 上下段） */
export interface SelectionContext {
  kind?: SelKind
  sentence?: string // 选中内容所在的句子
  paragraph?: string // 选中内容所在的段落
  prevPara?: string // 上一段
  nextPara?: string // 下一段
}

export interface SelectionInfo {
  text: string
  anchor: { anchor_type: AnchorType; value: string }
  menuX: number
  menuY: number
  translated?: boolean // 选中的是译文（锚点仍指向原文段落）
  ctx?: SelectionContext // 语境（选中时由阅读器填好；PDF 正文选区在文字段落就绪后补上）
}

export interface AnnotationRecord {
  id: string
  source_id: string
  cfi: string
  style: 'highlight' | 'underline' | 'outline'  // outline 用于收藏与定位时的临时标示
  color: string
  text_excerpt: string
  note: string
  created_at: string
  updated_at: string
}

export interface FavoriteRecord {
  id: string
  source_id: string
  source_title: string
  cfi: string
  text_excerpt: string
  note: string
  created_at: string
}

export interface ReaderApi {
  goTo: (href: string) => Promise<void>
  setFontSize: (px: number) => void
  setFlow: (flow: 'scrolled' | 'paginated') => void
  goLeft: () => void
  goRight: () => void
  toc: Array<{ label: string; href: string; depth: number }>
  addAnnotation: (a: AnnotationRecord) => void
  deleteAnnotation: (cfi: string) => void
  lastCfi: () => string
  setPdfScale?: (s: number) => void
  setTheme?: (t: { bg: string; fg?: string }) => void
  goToPage?: (n: number) => void
  fitWidth?: () => number // PDF：返回让页面填满原文栏宽度的缩放值
}

export interface LocationInfo { cfi: string; fraction: number; label: string; total?: number }

export type AiMode = 'mock' | 'live'
