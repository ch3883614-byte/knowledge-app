// SQLite（sql.js / WASM）。阶段 0 在浏览器与 Tauri WebView 中都可运行；
// 持久化到数据文件夹将在接入 Tauri 文件系统后完成（见 README）。
import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import schema from './schema.sql?raw'
import type { QARecord, Source, Anchor, ExtractionRecord } from '../types'

let db: any = null

export async function getDb() {
  if (db) return db
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  db = new SQL.Database()
  db.run(schema)
  return db
}

const now = () => new Date().toISOString()
const uid = () => crypto.randomUUID()

export async function addSource(s: Omit<Source, 'id' | 'imported_at'>): Promise<Source> {
  const d = await getDb()
  const row: Source = { ...s, id: uid(), imported_at: now() }
  d.run('INSERT INTO sources (id,type,title,language,file_path,imported_at) VALUES (?,?,?,?,?,?)',
    [row.id, row.type, row.title, row.language, row.file_path, row.imported_at])
  return row
}

export async function addAnchor(sourceId: string, anchor_type: string, value: string, excerpt: string): Promise<Anchor> {
  const d = await getDb()
  const row: Anchor = { id: uid(), source_id: sourceId, anchor_type: anchor_type as Anchor['anchor_type'], value, text_excerpt: excerpt, created_at: now() }
  d.run('INSERT INTO anchors (id,source_id,anchor_type,value,text_excerpt,created_at) VALUES (?,?,?,?,?,?)',
    [row.id, sourceId, anchor_type, value, excerpt, row.created_at])
  return row
}

export async function saveQA(anchorId: string | null, question: string, answer: string, model: string, mode: string): Promise<QARecord> {
  const d = await getDb()
  const row: QARecord = { id: uid(), anchor_id: anchorId, question, answer, model, mode: mode as QARecord['mode'], created_at: now() }
  d.run('INSERT INTO qa (id,anchor_id,question,answer,model,mode,created_at) VALUES (?,?,?,?,?,?,?)',
    [row.id, anchorId, question, answer, model, mode, row.created_at])
  return row
}

export async function saveExtraction(anchorId: string | null, kind: string, json: string): Promise<ExtractionRecord> {
  const d = await getDb()
  const row: ExtractionRecord = { id: uid(), anchor_id: anchorId, kind: kind as ExtractionRecord['kind'], json, created_at: now() }
  d.run('INSERT INTO extractions (id,anchor_id,kind,json,created_at) VALUES (?,?,?,?,?)',
    [row.id, anchorId, kind, json, row.created_at])
  return row
}

export async function logOp(kind: string, model: string, mode: string, ms: number) {
  const d = await getDb()
  d.run('INSERT INTO ai_ops (id,kind,model,mode,ms,created_at) VALUES (?,?,?,?,?,?)', [uid(), kind, model, mode, ms, now()])
}

export async function counts(): Promise<Record<string, number>> {
  const d = await getDb()
  const out: Record<string, number> = {}
  for (const t of ['sources', 'anchors', 'qa', 'extractions', 'ai_ops']) {
    const r = d.exec(`SELECT COUNT(*) AS n FROM ${t}`)
    out[t] = r[0]?.values[0]?.[0] ?? 0
  }
  return out
}

export async function listQA(): Promise<unknown[]> {
  const d = await getDb()
  const r = d.exec('SELECT id, question, answer, mode, created_at FROM qa ORDER BY created_at')
  if (!r[0]) return []
  return r[0].values.map((v: any[]) => ({ id: v[0], question: v[1], answer: v[2], mode: v[3], created_at: v[4] }))
}

/** 导出整个数据库为字节（用于备份 / 写入数据文件夹） */
export async function exportDb(): Promise<Uint8Array> {
  const d = await getDb()
  return d.export()
}
