// SQLite（sql.js / WASM）。阶段 0 在浏览器与 Tauri WebView 中都可运行；
// 持久化到数据文件夹将在接入 Tauri 文件系统后完成（见 README）。
import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import schema from './schema.sql?raw'
import type { QARecord, Source, Anchor, ExtractionRecord, AnnotationRecord, FavoriteRecord } from '../types'
import type { ConceptGraph } from '../ai/validate'

let db: any = null

export async function getDb() {
  if (db) return db
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  db = new SQL.Database()
  db.run(schema)
  migrate()
  return db
}

/** 旧版本数据库补列（已存在则忽略） */
function migrate() {
  const cols = ['last_cfi', 'format']
  for (const c of cols) {
    try { db.run(`ALTER TABLE sources ADD COLUMN ${c} TEXT`) } catch { /* 已存在 */ }
  }
}

export async function updateSourceLocation(id: string, cfi: string) {
  const d = await getDb()
  try { d.run('UPDATE sources SET last_cfi=? WHERE id=?', [cfi, id]); scheduleSave() } catch { /* 旧库未迁移 */ }
}

export async function getSourceLocation(id: string): Promise<string | null> {
  const d = await getDb()
  try {
    const r = d.exec('SELECT last_cfi FROM sources WHERE id=?', [id])
    return r[0]?.values[0]?.[0] ?? null
  } catch { return null }
}

const now = () => new Date().toISOString()
const uid = () => crypto.randomUUID()

export async function addSource(s: Omit<Source, 'id' | 'imported_at'>): Promise<Source> {
  const d = await getDb()
  const row: Source = { ...s, id: uid(), imported_at: now() }
  d.run('INSERT INTO sources (id,type,title,language,file_path,imported_at,format) VALUES (?,?,?,?,?,?,?)',
    [row.id, row.type, row.title, row.language, row.file_path, row.imported_at, (s as any).format ?? null])
  scheduleSave()
  return row
}

export async function addAnchor(sourceId: string, anchor_type: string, value: string, excerpt: string): Promise<Anchor> {
  const d = await getDb()
  const row: Anchor = { id: uid(), source_id: sourceId, anchor_type: anchor_type as Anchor['anchor_type'], value, text_excerpt: excerpt, created_at: now() }
  d.run('INSERT INTO anchors (id,source_id,anchor_type,value,text_excerpt,created_at) VALUES (?,?,?,?,?,?)',
    [row.id, sourceId, anchor_type, value, excerpt, row.created_at])
  scheduleSave()
  return row
}

export async function saveQA(anchorId: string | null, question: string, answer: string, model: string, mode: string): Promise<QARecord> {
  const d = await getDb()
  const row: QARecord = { id: uid(), anchor_id: anchorId, question, answer, model, mode: mode as QARecord['mode'], created_at: now() }
  d.run('INSERT INTO qa (id,anchor_id,question,answer,model,mode,created_at) VALUES (?,?,?,?,?,?,?)',
    [row.id, anchorId, question, answer, model, mode, row.created_at])
  scheduleSave()
  return row
}

export async function saveExtraction(anchorId: string | null, kind: string, json: string): Promise<ExtractionRecord> {
  const d = await getDb()
  const row: ExtractionRecord = { id: uid(), anchor_id: anchorId, kind: kind as ExtractionRecord['kind'], json, created_at: now() }
  d.run('INSERT INTO extractions (id,anchor_id,kind,json,created_at) VALUES (?,?,?,?,?)',
    [row.id, anchorId, kind, json, row.created_at])
  scheduleSave()
  return row
}

export async function logOp(kind: string, model: string, mode: string, ms: number) {
  const d = await getDb()
  d.run('INSERT INTO ai_ops (id,kind,model,mode,ms,created_at) VALUES (?,?,?,?,?,?)', [uid(), kind, model, mode, ms, now()])
  scheduleSave()
}

export async function counts(): Promise<Record<string, number>> {
  const d = await getDb()
  const out: Record<string, number> = {}
  for (const t of ['sources', 'anchors', 'qa', 'extractions', 'ai_ops', 'annotations', 'favorites', 'concepts', 'topics', 'topic_items']) {
    const r = d.exec(`SELECT COUNT(*) AS n FROM ${t}`)
    out[t] = r[0]?.values[0]?.[0] ?? 0
  }
  return out
}

export async function listSources(): Promise<Source[]> {
  const d = await getDb()
  const r = d.exec('SELECT id,type,title,language,file_path,imported_at,format FROM sources ORDER BY imported_at')
  if (!r[0]) return []
  return r[0].values.map((v: any[]) => ({ id: v[0], type: v[1], title: v[2], language: v[3], file_path: v[4], imported_at: v[5], format: v[6] ?? v[1] }))
}

export async function getSource(id: string): Promise<Source | null> {
  const d = await getDb()
  const r = d.exec('SELECT id,type,title,language,file_path,imported_at,format FROM sources WHERE id=?', [id])
  if (!r[0]) return null
  const v = r[0].values[0]
  return { id: v[0], type: v[1], title: v[2], language: v[3], file_path: v[4], imported_at: v[5], format: v[6] ?? v[1] }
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

/** 用已有字节替换内存数据库（启动时从数据文件夹加载） */
export async function importDb(bytes: Uint8Array) {
  const d = await getDb()
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  db = new SQL.Database(bytes)
  db.run(schema) // 补齐可能缺失的表
  migrate()
  void d
}

/* ---------- 标注（高亮 / 下划线 / 笔记） ---------- */
export async function addAnnotationRow(a: Omit<AnnotationRecord, 'id' | 'created_at' | 'updated_at'>): Promise<AnnotationRecord> {
  const d = await getDb()
  const t = now()
  const row: AnnotationRecord = { ...a, id: uid(), created_at: t, updated_at: t }
  d.run('INSERT INTO annotations (id,source_id,cfi,style,color,text_excerpt,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    [row.id, row.source_id, row.cfi, row.style, row.color, row.text_excerpt, row.note, row.created_at, row.updated_at])
  scheduleSave()
  return row
}

export async function listAnnotations(sourceId: string): Promise<AnnotationRecord[]> {
  const d = await getDb()
  const r = d.exec('SELECT id,source_id,cfi,style,color,text_excerpt,note,created_at,updated_at FROM annotations WHERE source_id=? ORDER BY created_at', [sourceId])
  if (!r[0]) return []
  return r[0].values.map((v: any[]) => ({ id: v[0], source_id: v[1], cfi: v[2], style: v[3], color: v[4], text_excerpt: v[5], note: v[6], created_at: v[7], updated_at: v[8] }))
}

export async function updateAnnotationNote(id: string, note: string) {
  const d = await getDb()
  d.run('UPDATE annotations SET note=?, updated_at=? WHERE id=?', [note, now(), id])
  scheduleSave()
}

export async function deleteAnnotationRow(id: string) {
  const d = await getDb()
  d.run('DELETE FROM annotations WHERE id=?', [id])
  scheduleSave()
}

/* ---------- 收藏夹 ---------- */
export async function addFavorite(sourceId: string, cfi: string, excerpt: string): Promise<string> {
  const d = await getDb()
  const id = uid()
  d.run('INSERT INTO favorites (id,source_id,cfi,text_excerpt,note,created_at) VALUES (?,?,?,?,?,?)', [id, sourceId, cfi, excerpt, '', now()])
  scheduleSave()
  return id
}

export async function listFavorites(): Promise<FavoriteRecord[]> {
  const d = await getDb()
  const r = d.exec('SELECT f.id, f.source_id, s.title, f.cfi, f.text_excerpt, f.note, f.created_at FROM favorites f LEFT JOIN sources s ON s.id = f.source_id ORDER BY f.created_at DESC')
  if (!r[0]) return []
  return r[0].values.map((v: any[]) => ({ id: v[0], source_id: v[1], source_title: v[2] ?? '（来源已删除）', cfi: v[3], text_excerpt: v[4], note: v[5] ?? '', created_at: v[6] }))
}

export async function deleteFavoriteRow(id: string) {
  const d = await getDb()
  d.run('DELETE FROM favorites WHERE id=?', [id])
  scheduleSave()
}

export async function favoritesForSource(sourceId: string): Promise<FavoriteRecord[]> {
  const d = await getDb()
  const r = d.exec('SELECT id, cfi, text_excerpt, created_at FROM favorites WHERE source_id=? ORDER BY created_at', [sourceId])
  if (!r[0]) return []
  return r[0].values.map((v: any[]) => ({ id: v[0], source_id: sourceId, source_title: '', cfi: v[1], text_excerpt: v[2], note: '', created_at: v[3] }))
}

/* ---------- 概念库 ---------- */
/** 把一次抽取（中心 + 相关概念）存入概念库；同名同中心的只保留一条 */
export async function saveConceptSet(g: ConceptGraph, sourceId: string | null, anchorId: string | null): Promise<number> {
  const d = await getDb()
  const t = now()
  let n = 0
  const rows: Array<[string, string, string, string, string]> = [[g.center, '', '', '中心概念', '文本']]
  for (const c of g.concepts) rows.push([c.name, g.center, c.year ?? '', c.relation ?? '相关', c.origin ?? ''])
  for (const [name, center, year, relation, origin] of rows) {
    const r = d.exec('SELECT id FROM concepts WHERE name=? AND center_name=?', [name, center])
    if (r[0]?.values.length) continue
    d.run('INSERT INTO concepts (id,name,center_name,year,relation,origin,source_id,anchor_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)', [uid(), name, center, year, relation, origin, sourceId, anchorId, t])
    n++
  }
  scheduleSave()
  return n
}

export async function listConcepts(): Promise<Array<{ name: string; center_name: string; year: string; relation: string; origin: string }>> {
  const d = await getDb()
  const r = d.exec('SELECT name,center_name,year,relation,origin FROM concepts ORDER BY created_at DESC')
  return r[0] ? r[0].values.map((v: any[]) => ({ name: v[0], center_name: v[1], year: v[2], relation: v[3], origin: v[4] })) : []
}

/** 某个来源最近一次概念抽取结果（打开书时恢复图谱） */
export async function latestConceptGraph(sourceId: string): Promise<ConceptGraph | null> {
  const d = await getDb()
  const r = d.exec("SELECT e.json FROM extractions e LEFT JOIN anchors a ON a.id = e.anchor_id WHERE a.source_id=? AND e.kind='concepts' ORDER BY e.created_at DESC LIMIT 1", [sourceId])
  if (!r[0]?.values[0]) return null
  try { return JSON.parse(r[0].values[0][0]) } catch { return null }
}

/* ---------- 议题 ---------- */
export interface Topic { id: string; name: string; note: string; created_at: string }
export interface TopicItem { id: string; kind: string; ref_id: string; added_at: string }
export interface TopicContextBlock { kind: string; source: string; text: string }

export async function listTopics(): Promise<Topic[]> {
  const d = await getDb()
  const r = d.exec('SELECT id,name,note,created_at FROM topics ORDER BY created_at')
  return r[0] ? r[0].values.map((v: any[]) => ({ id: v[0], name: v[1], note: v[2] ?? '', created_at: v[3] })) : []
}
export async function addTopic(name: string, note = ''): Promise<Topic> {
  const d = await getDb()
  const t: Topic = { id: uid(), name, note, created_at: now() }
  d.run('INSERT INTO topics (id,name,note,created_at) VALUES (?,?,?,?)', [t.id, t.name, t.note, t.created_at])
  scheduleSave(); return t
}
export async function updateTopic(id: string, name: string, note: string) {
  const d = await getDb(); d.run('UPDATE topics SET name=?, note=? WHERE id=?', [name, note, id]); scheduleSave()
}
export async function deleteTopic(id: string) {
  const d = await getDb(); d.run('DELETE FROM topic_items WHERE topic_id=?', [id]); d.run('DELETE FROM topics WHERE id=?', [id]); scheduleSave()
}
export async function addToTopic(topicId: string, kind: string, refId: string) {
  const d = await getDb()
  const r = d.exec('SELECT id FROM topic_items WHERE topic_id=? AND kind=? AND ref_id=?', [topicId, kind, refId])
  if (r[0]?.values.length) return false
  d.run('INSERT INTO topic_items (id,topic_id,kind,ref_id,added_at) VALUES (?,?,?,?,?)', [uid(), topicId, kind, refId, now()])
  scheduleSave(); return true
}
export async function removeTopicItem(id: string) {
  const d = await getDb(); d.run('DELETE FROM topic_items WHERE id=?', [id]); scheduleSave()
}
export async function listTopicItems(topicId: string): Promise<TopicItem[]> {
  const d = await getDb()
  const r = d.exec('SELECT id,kind,ref_id,added_at FROM topic_items WHERE topic_id=? ORDER BY added_at', [topicId])
  return r[0] ? r[0].values.map((v: any[]) => ({ id: v[0], kind: v[1], ref_id: v[2], added_at: v[3] })) : []
}
/** 把议题里的条目拼成带来源的上下文块（跨材料提问用） */
export async function topicContext(topicId: string): Promise<TopicContextBlock[]> {
  const d = await getDb()
  const items = await listTopicItems(topicId)
  const out: TopicContextBlock[] = []
  const title = async (sourceId: string | null) => {
    if (!sourceId) return '未知来源'
    const r = d.exec('SELECT title FROM sources WHERE id=?', [sourceId]); return r[0]?.values[0]?.[0] ?? '未知来源'
  }
  for (const it of items) {
    if (it.kind === 'favorite') {
      const r = d.exec('SELECT f.text_excerpt, f.source_id, f.note FROM favorites f WHERE f.id=?', [it.ref_id])
      if (r[0]?.values[0]) out.push({ kind: '摘句', source: await title(r[0].values[0][1]), text: r[0].values[0][0] + (r[0].values[0][2] ? `（备注：${r[0].values[0][2]}）` : '') })
    } else if (it.kind === 'annotation') {
      const r = d.exec('SELECT a.text_excerpt, a.source_id, a.note FROM annotations a WHERE a.id=?', [it.ref_id])
      if (r[0]?.values[0]) out.push({ kind: r[0].values[0][2] ? '笔记' : '划线', source: await title(r[0].values[0][1]), text: r[0].values[0][0] + (r[0].values[0][2] ? `（我的笔记：${r[0].values[0][2]}）` : '') })
    } else if (it.kind === 'qa') {
      const r = d.exec('SELECT q.question, q.answer FROM qa q WHERE q.id=?', [it.ref_id])
      if (r[0]?.values[0]) out.push({ kind: '问答', source: '我的提问', text: `问：${r[0].values[0][0]}\n答：${r[0].values[0][1]}` })
    } else if (it.kind === 'concept') {
      const r = d.exec('SELECT name, center_name, relation, origin FROM concepts WHERE id=?', [it.ref_id])
      if (r[0]?.values[0]) { const [n, c, rel, o] = r[0].values[0]; out.push({ kind: '概念', source: o || '概念库', text: c ? `「${n}」与「${c}」的关系：${rel}` : `中心概念「${n}」` }) }
    }
  }
  return out
}

export interface TopicItemInfo { id: string; kind: string; ref_id: string; source: string; text: string }
/** 议题条目的可读描述（带条目 id，便于移除） */
export async function describeTopicItems(topicId: string): Promise<TopicItemInfo[]> {
  const d = await getDb()
  const items = await listTopicItems(topicId)
  const out: TopicItemInfo[] = []
  const title = (sourceId: string | null) => {
    if (!sourceId) return '未知来源'
    const r = d.exec('SELECT title FROM sources WHERE id=?', [sourceId]); return r[0]?.values[0]?.[0] ?? '未知来源'
  }
  for (const it of items) {
    const v = (sql: string) => d.exec(sql, [it.ref_id])[0]?.values[0]
    if (it.kind === 'favorite') { const r = v('SELECT text_excerpt, source_id, note FROM favorites WHERE id=?'); if (r) out.push({ id: it.id, kind: '摘句', ref_id: it.ref_id, source: title(r[1]), text: r[0] + (r[2] ? `（备注：${r[2]}）` : '') }) }
    else if (it.kind === 'annotation') { const r = v('SELECT text_excerpt, source_id, note FROM annotations WHERE id=?'); if (r) out.push({ id: it.id, kind: r[2] ? '笔记' : '划线', ref_id: it.ref_id, source: title(r[1]), text: r[0] + (r[2] ? `（我的笔记：${r[2]}）` : '') }) }
    else if (it.kind === 'qa') { const r = v('SELECT question, answer FROM qa WHERE id=?'); if (r) out.push({ id: it.id, kind: '问答', ref_id: it.ref_id, source: '我的提问', text: `问：${r[0]}\n答：${r[1]}` }) }
    else if (it.kind === 'concept') { const r = v('SELECT name, center_name, relation, origin FROM concepts WHERE id=?'); if (r) out.push({ id: it.id, kind: '概念', ref_id: it.ref_id, source: r[3] || '概念库', text: r[1] ? `「${r[0]}」与「${r[1]}」的关系：${r[2]}` : `中心概念「${r[0]}」` }) }
    else if (it.kind === 'source') { const r = v('SELECT title FROM sources WHERE id=?'); if (r) out.push({ id: it.id, kind: '材料', ref_id: it.ref_id, source: r[0], text: '' }) }
  }
  return out
}
/** 把图谱（中心 + 概念）link 到议题 */
export async function linkConceptSetToTopic(g: ConceptGraph, topicId: string): Promise<number> {
  const d = await getDb(); let n = 0
  const names: Array<[string, string]> = [[g.center, ''], ...g.concepts.map(c => [c.name, g.center] as [string, string])]
  for (const [name, center] of names) {
    const r = d.exec('SELECT id FROM concepts WHERE name=? AND center_name=?', [name, center])
    const id = r[0]?.values[0]?.[0]; if (id && await addToTopic(topicId, 'concept', id)) n++
  }
  return n
}

/* ---------- 持久化：每次写入后稍后把数据库写到数据文件夹 ---------- */
let saveTimer: ReturnType<typeof setTimeout> | null = null
export function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { saveTimer = null; saveDbToDisk().catch(e => console.warn('数据库保存失败', e)) }, 600)
}

export async function saveDbToDisk() {
  if (!window.__TAURI_INTERNALS__) return // 浏览器模式下不落盘
  const { invoke } = await import('@tauri-apps/api/core')
  const bytes = await exportDb()
  await invoke('write_app_file', { name: 'knowledge.db', data: Array.from(bytes) })
}

export async function loadDbFromDisk(): Promise<boolean> {
  if (!window.__TAURI_INTERNALS__) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const data = await invoke<number[]>('read_app_file', { name: 'knowledge.db' })
    if (Array.isArray(data) && data.length > 0) { await importDb(new Uint8Array(data)); return true }
  } catch { /* 首次运行没有文件 */ }
  return false
}
