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

/** 正式版：一次性清掉预览版内置"示例文件"及其划线 / 笔记 / 收藏 / 问答 / 概念，以及随之变空的议题。
 *  只认 没有本地路径 且 标题含「示例 / 验证 / 测试 / sample」的书，用户自己导入的书（有路径）不受影响。 */
function purgePreviewSamples() {
  if (typeof localStorage === 'undefined' || localStorage.getItem('ks.previewPurged') === '1') return
  try {
    const r = db.exec("SELECT id, title FROM sources WHERE (file_path IS NULL OR file_path = '') AND (title LIKE '%示例%' OR title LIKE '%验证%' OR title LIKE '%测试%' OR title LIKE 'sample%' OR title LIKE '拖放测试%')")
    const ids = (r[0]?.values ?? []).map((v: any[]) => String(v[0]))
    if (ids.length) { deleteSourcesCascade(ids); db.run('DELETE FROM ai_ops'); scheduleSave() } // 预览期的 AI 调用统计一并清零
  } catch (e) { console.warn('清理示例数据失败', e) }
  localStorage.setItem('ks.previewPurged', '1')
}

/** 删除若干本书：连同它们的划线 / 笔记 / 收藏 / 问答 / 概念 / 译文 / 议题条目，以及随之变空的议题。不碰原文件。 */
function deleteSourcesCascade(ids: string[]) {
  if (!ids.length) return
  const q = ids.map(() => '?').join(',')
  const col = (sql: string, params: string[]) => (db.exec(sql, params)[0]?.values ?? []).map((v: any[]) => String(v[0]))
  const anchorIds = col(`SELECT id FROM anchors WHERE source_id IN (${q})`, ids)
  const annIds = col(`SELECT id FROM annotations WHERE source_id IN (${q})`, ids)
  const favIds = col(`SELECT id FROM favorites WHERE source_id IN (${q})`, ids)
  const conceptIds = col(`SELECT id FROM concepts WHERE source_id IN (${q})`, ids)
  const refs = [...ids, ...annIds, ...favIds, ...conceptIds]
  if (refs.length) db.run(`DELETE FROM topic_items WHERE ref_id IN (${refs.map(() => '?').join(',')})`, refs)
  if (anchorIds.length) {
    const aq = anchorIds.map(() => '?').join(',')
    const qaIds = col(`SELECT id FROM qa WHERE anchor_id IN (${aq})`, anchorIds)
    if (qaIds.length) db.run(`DELETE FROM topic_items WHERE ref_id IN (${qaIds.map(() => '?').join(',')})`, qaIds)
    db.run(`DELETE FROM qa WHERE anchor_id IN (${aq})`, anchorIds)
    db.run(`DELETE FROM extractions WHERE anchor_id IN (${aq})`, anchorIds)
    db.run(`DELETE FROM concepts WHERE anchor_id IN (${aq})`, anchorIds)
    db.run(`DELETE FROM anchors WHERE id IN (${aq})`, anchorIds)
  }
  db.run(`DELETE FROM annotations WHERE source_id IN (${q})`, ids)
  db.run(`DELETE FROM favorites WHERE source_id IN (${q})`, ids)
  db.run(`DELETE FROM translations WHERE source_id IN (${q})`, ids)
  db.run(`DELETE FROM concepts WHERE source_id IN (${q})`, ids)
  db.run(`DELETE FROM sources WHERE id IN (${q})`, ids)
  // 随之变空的议题（没有条目、也没有子议题）逐层删除
  for (let i = 0; i < 10; i++) {
    const empty = db.exec(`SELECT t.id FROM topics t WHERE NOT EXISTS (SELECT 1 FROM topic_items i WHERE i.topic_id = t.id) AND NOT EXISTS (SELECT 1 FROM topics c WHERE c.parent_id = t.id)`)[0]?.values ?? []
    if (!empty.length) break
    const eq = empty.map((v: any[]) => String(v[0]))
    db.run(`UPDATE annotations SET topic_id=NULL WHERE topic_id IN (${eq.map(() => '?').join(',')})`, eq)
    db.run(`UPDATE favorites SET topic_id=NULL WHERE topic_id IN (${eq.map(() => '?').join(',')})`, eq)
    db.run(`DELETE FROM topics WHERE id IN (${eq.map(() => '?').join(',')})`, eq)
  }
}

/** 用户主动从书架删除一本书 */
export async function deleteSourceCascade(id: string) {
  await getDb()
  deleteSourcesCascade([id])
  scheduleSave()
}

/** 旧版本数据库补列（已存在则忽略） */
function migrate() {
  const cols: Array<[string, string]> = [['sources', 'last_cfi'], ['sources', 'format'], ['annotations', 'topic_id'], ['favorites', 'topic_id'], ['topics', 'parent_id'], ['topics', 'path'], ['topics', 'level']]
  for (const [t, c] of cols) {
    try { db.run(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`) } catch { /* 已存在 */ }
  }
}

/** 重新指定这本书的文件位置（文件被移动 / 改名，或早期导入没记路径时） */
export async function updateSourcePath(id: string, path: string) {
  const d = await getDb()
  d.run('UPDATE sources SET file_path=? WHERE id=?', [path, id]); scheduleSave()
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

;(window as any).__ksDb = { exportDb, importDb, listSources, listTopics, listFavorites, listQA } // 测试用

/** 用已有字节替换内存数据库（启动时从数据文件夹加载） */
export async function importDb(bytes: Uint8Array) {
  const d = await getDb()
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  db = new SQL.Database(bytes)
  db.run(schema) // 补齐可能缺失的表
  migrate()
  purgePreviewSamples() // 正式版首次启动：清掉预览版示例及其标注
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

/* ---------- 议题（AI 自动归类，层级 1–3 级） ---------- */
export interface Topic { id: string; name: string; note: string; created_at: string; parent_id: string | null; path: string; level: number }
export interface ClassifiedItem { kind: 'annotation' | 'favorite'; id: string; label: string; text: string; note: string; source_id: string | null; source_title: string; cfi: string; topic_id: string | null; topic_path: string; created_at: string }

export async function listTopics(): Promise<Topic[]> {
  const d = await getDb()
  const r = d.exec('SELECT id,name,note,created_at,parent_id,path,level FROM topics ORDER BY path')
  return r[0] ? r[0].values.map((v: any[]) => ({ id: v[0], name: v[1], note: v[2] ?? '', created_at: v[3], parent_id: v[4] ?? null, path: v[5] ?? v[1], level: v[6] ?? 1 })) : []
}
/** 确保一条议题路径存在（逐级创建），返回末级 id */
export async function ensureTopicPath(names: string[]): Promise<string> {
  const d = await getDb()
  let parentId: string | null = null, path = ''
  for (const raw of names.map(n => n.trim()).filter(Boolean).slice(0, 3)) {
    path = path ? `${path} / ${raw}` : raw
    let r = d.exec('SELECT id FROM topics WHERE path=?', [path])
    let id = r[0]?.values[0]?.[0] as string | undefined
    if (!id) { id = uid(); d.run('INSERT INTO topics (id,name,note,created_at,parent_id,path,level) VALUES (?,?,?,?,?,?,?)', [id, raw, '', now(), parentId, path, path.split(' / ').length]) }
    parentId = id
  }
  scheduleSave()
  return parentId ?? ''
}
export async function renameTopic(id: string, name: string) {
  const d = await getDb()
  const t = (await listTopics()).find(x => x.id === id); if (!t) return
  const oldPath = t.path, newPath = oldPath.split(' / ').slice(0, -1).concat(name.trim()).join(' / ')
  const all = await listTopics()
  for (const x of all.filter(x => x.path === oldPath || x.path.startsWith(oldPath + ' / '))) {
    const p = newPath + x.path.slice(oldPath.length)
    d.run('UPDATE topics SET name=?, path=? WHERE id=?', [x.id === id ? name.trim() : x.name, p, x.id])
  }
  scheduleSave()
}
export async function deleteTopic(id: string) {
  const d = await getDb()
  const t = (await listTopics()).find(x => x.id === id); if (!t) return
  const all = await listTopics()
  const ids = all.filter(x => x.id === id || x.path.startsWith(t.path + ' / ')).map(x => x.id)
  for (const i of ids) { d.run('UPDATE annotations SET topic_id=NULL WHERE topic_id=?', [i]); d.run('UPDATE favorites SET topic_id=NULL WHERE topic_id=?', [i]); d.run('DELETE FROM topics WHERE id=?', [i]) }
  scheduleSave()
}
export async function setTopicFor(kind: 'annotation' | 'favorite', id: string, topicId: string | null) {
  const d = await getDb(); d.run(`UPDATE ${kind === 'annotation' ? 'annotations' : 'favorites'} SET topic_id=? WHERE id=?`, [topicId, id]); scheduleSave()
}
/** 尚未归类的条目（划线 / 下划线 / 批注 / 收藏），供 AI 批量归类 */
export async function pendingClassification(limit = 15): Promise<Array<{ kind: 'annotation' | 'favorite'; id: string; text: string; source: string }>> {
  const d = await getDb()
  const title = (sid: string | null) => { if (!sid) return ''; const r = d.exec('SELECT title FROM sources WHERE id=?', [sid]); return r[0]?.values[0]?.[0] ?? '' }
  const out: Array<{ kind: 'annotation' | 'favorite'; id: string; text: string; source: string }> = []
  for (const v of d.exec("SELECT a.id, a.text_excerpt, a.note, a.source_id FROM annotations a LEFT JOIN topics t ON t.id=a.topic_id WHERE a.topic_id IS NULL ORDER BY a.created_at DESC LIMIT ?", [limit])[0]?.values ?? [])
    out.push({ kind: 'annotation', id: v[0], text: (v[2] ? `【笔记】${v[2]}\n` : '') + (v[1] ?? ''), source: title(v[3]) })
  for (const v of d.exec("SELECT f.id, f.text_excerpt, f.source_id FROM favorites f WHERE f.topic_id IS NULL ORDER BY f.created_at DESC LIMIT ?", [limit])[0]?.values ?? [])
    out.push({ kind: 'favorite', id: v[0], text: v[1] ?? '', source: title(v[2]) })
  return out.slice(0, limit)
}
/** 所有已归类条目（用于"按议题整体"浏览与议题页） */
export async function classifiedItems(): Promise<ClassifiedItem[]> {
  const d = await getDb()
  const topics = await listTopics()
  const pathOf = (id: string | null) => topics.find(t => t.id === id)?.path ?? ''
  const title = (sid: string | null) => { if (!sid) return ''; const r = d.exec('SELECT title FROM sources WHERE id=?', [sid]); return r[0]?.values[0]?.[0] ?? '' }
  const out: ClassifiedItem[] = []
  for (const v of d.exec('SELECT id,text_excerpt,note,source_id,cfi,style,topic_id,created_at FROM annotations')[0]?.values ?? [])
    out.push({ kind: 'annotation', id: v[0], label: v[5] === 'underline' ? '下划线' : (v[2] ? '笔记' : '高亮'), text: v[1] ?? '', note: v[2] ?? '', source_id: v[3], source_title: title(v[3]), cfi: v[4] ?? '', topic_id: v[6], topic_path: pathOf(v[6]), created_at: v[7] })
  for (const v of d.exec('SELECT id,text_excerpt,note,source_id,cfi,topic_id,created_at FROM favorites')[0]?.values ?? [])
    out.push({ kind: 'favorite', id: v[0], label: '收藏', text: v[1] ?? '', note: v[2] ?? '', source_id: v[3], source_title: title(v[3]), cfi: v[4], topic_id: v[5], topic_path: pathOf(v[5]), created_at: v[6] })
  return out
}

/* ---------- 段落对照翻译（缓存） ---------- */
export async function getTranslations(sourceId: string): Promise<Record<string, string>> {
  const d = await getDb(); const r = d.exec('SELECT key, dst FROM translations WHERE source_id=?', [sourceId])
  const out: Record<string, string> = {}
  for (const v of r[0]?.values ?? []) out[v[0]] = v[1]
  return out
}
export async function clearTranslations() { const d = await getDb(); d.run('DELETE FROM translations'); scheduleSave() }
export async function saveTranslation(sourceId: string, href: string, key: string, src: string, dst: string) {
  const d = await getDb()
  d.run('INSERT OR REPLACE INTO translations (id,source_id,href,key,src,dst,created_at) VALUES (?,?,?,?,?,?,?)', [uid(), sourceId, href, key, src, dst, now()])
  scheduleSave()
}

/* ---------- 全库搜索 ---------- */
export type SearchKind = 'source' | 'annotation' | 'qa' | 'extraction' | 'concept' | 'topic'
export interface SearchHit { kind: SearchKind; id: string; title: string; snippet: string; source_id: string | null; source_title: string; cfi: string | null; topic_id: string | null; created_at: string }
export async function searchAll(qRaw: string): Promise<SearchHit[]> {
  const q = qRaw.trim(); if (!q) return []
  const d = await getDb(); const like = `%${q}%`
  const srcTitle = (id: string | null) => { if (!id) return ''; const r = d.exec('SELECT title FROM sources WHERE id=?', [id]); return r[0]?.values[0]?.[0] ?? '' }
  const anchorInfo = (anchorId: string | null) => { if (!anchorId) return { source_id: null as string | null, cfi: null as string | null, excerpt: '' }; const r = d.exec('SELECT a.source_id, a.value, a.text_excerpt FROM anchors a WHERE a.id=?', [anchorId]); const v = r[0]?.values[0]; return { source_id: v?.[0] ?? null, cfi: v?.[1] ?? null, excerpt: v?.[2] ?? '' } }
  const out: SearchHit[] = []
  for (const v of d.exec('SELECT id, title FROM sources WHERE title LIKE ?', [like])[0]?.values ?? []) out.push({ kind: 'source', id: v[0], title: v[1], snippet: '书籍 / 文档', source_id: v[0], source_title: v[1], cfi: null, topic_id: null, created_at: '' })
  for (const v of d.exec('SELECT id, source_id, cfi, text_excerpt, note, topic_id, created_at FROM annotations WHERE text_excerpt LIKE ? OR note LIKE ? ORDER BY created_at DESC', [like, like])[0]?.values ?? [])
    out.push({ kind: 'annotation', id: v[0], title: (v[3] ?? '').slice(0, 60), snippet: v[4] ? '笔记：' + v[4] : '', source_id: v[1], source_title: srcTitle(v[1]), cfi: v[2], topic_id: v[5] ?? null, created_at: v[6] })
  for (const v of d.exec('SELECT id, anchor_id, question, answer, created_at FROM qa WHERE question LIKE ? OR answer LIKE ? ORDER BY created_at DESC', [like, like])[0]?.values ?? []) {
    const a = anchorInfo(v[1]); out.push({ kind: 'qa', id: v[0], title: v[2], snippet: (v[3] ?? '').slice(0, 100), source_id: a.source_id, source_title: srcTitle(a.source_id), cfi: a.cfi, topic_id: null, created_at: v[4] })
  }
  for (const v of d.exec("SELECT id, kind, json, anchor_id, created_at FROM extractions WHERE json LIKE ? ORDER BY created_at DESC", [like])[0]?.values ?? []) {
    const a = anchorInfo(v[3]); let text = ''; try { text = String(JSON.parse(v[2]).text ?? '').slice(0, 100) } catch { text = '' }
    out.push({ kind: 'extraction', id: v[0], title: v[1] === 'summary' ? '摘要' : v[1] === 'translate' ? '翻译' : '概念抽取', snippet: text, source_id: a.source_id, source_title: srcTitle(a.source_id), cfi: a.cfi, topic_id: null, created_at: v[4] })
  }
  for (const v of d.exec('SELECT id, name, center_name, year, origin, created_at FROM concepts WHERE name LIKE ? OR center_name LIKE ? OR origin LIKE ?', [like, like, like])[0]?.values ?? [])
    out.push({ kind: 'concept', id: v[0], title: v[1], snippet: `相关于「${v[2]}」${v[3] ? ' · ' + v[3] : ''}${v[4] ? ' · ' + v[4] : ''}`, source_id: null, source_title: '', cfi: null, topic_id: null, created_at: v[5] })
  for (const v of d.exec('SELECT id, name, created_at FROM topics WHERE name LIKE ?', [like])[0]?.values ?? [])
    out.push({ kind: 'topic', id: v[0], title: v[1], snippet: '议题', source_id: null, source_title: '', cfi: null, topic_id: v[0], created_at: v[2] })
  return out.slice(0, 80)
}

/* ---------- 记录页用：问答 / 调用日志 / 抽取历史 / 概念 ---------- */
export interface QADetail { id: string; question: string; answer: string; mode: string; model: string; created_at: string; source_id: string | null; source_title: string; cfi: string | null; excerpt: string }
export async function listQADetail(): Promise<QADetail[]> {
  const d = await getDb()
  const r = d.exec(`SELECT q.id, q.question, q.answer, q.mode, q.model, q.created_at, a.source_id, s.title, a.value, a.text_excerpt
    FROM qa q LEFT JOIN anchors a ON a.id = q.anchor_id LEFT JOIN sources s ON s.id = a.source_id ORDER BY q.created_at DESC`)
  return (r[0]?.values ?? []).map((v: any[]) => ({ id: v[0], question: v[1], answer: v[2], mode: v[3], model: v[4], created_at: v[5], source_id: v[6] ?? null, source_title: v[7] ?? '', cfi: v[8] ?? null, excerpt: v[9] ?? '' }))
}
export interface OpRecord { id: string; kind: string; model: string; mode: string; ms: number; created_at: string }
export async function listOps(): Promise<OpRecord[]> {
  const d = await getDb(); const r = d.exec('SELECT id, kind, model, mode, ms, created_at FROM ai_ops ORDER BY created_at DESC LIMIT 300')
  return (r[0]?.values ?? []).map((v: any[]) => ({ id: v[0], kind: v[1], model: v[2] ?? '', mode: v[3] ?? '', ms: v[4] ?? 0, created_at: v[5] }))
}
export interface ExtractionRecordFull { id: string; kind: string; text: string; created_at: string; source_id: string | null; source_title: string; cfi: string | null }
export async function listExtractionsFull(): Promise<ExtractionRecordFull[]> {
  const d = await getDb(); const r = d.exec('SELECT e.id, e.kind, e.json, e.created_at, a.source_id, s.title, a.value FROM extractions e LEFT JOIN anchors a ON a.id = e.anchor_id LEFT JOIN sources s ON s.id = a.source_id ORDER BY e.created_at DESC')
  return (r[0]?.values ?? []).map((v: any[]) => { let text = ''; try { const j = JSON.parse(v[2]); text = j.text ?? (j.center ? `中心：${j.center}；概念：${(j.concepts ?? []).map((c: any) => c.name).join('、')}` : '') } catch { text = v[2] } return { id: v[0], kind: v[1], text, created_at: v[3], source_id: v[4] ?? null, source_title: v[5] ?? '', cfi: v[6] ?? null } })
}
export interface ConceptRecordFull { id: string; name: string; center_name: string; year: string; relation: string; origin: string; created_at: string; source_title: string }
export async function listConceptsFull(): Promise<ConceptRecordFull[]> {
  const d = await getDb(); const r = d.exec('SELECT c.id, c.name, c.center_name, c.year, c.relation, c.origin, c.created_at, s.title FROM concepts c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.center_name, c.name')
  return (r[0]?.values ?? []).map((v: any[]) => ({ id: v[0], name: v[1], center_name: v[2], year: v[3] ?? '', relation: v[4] ?? '', origin: v[5] ?? '', created_at: v[6], source_title: v[7] ?? '' }))
}

/* ---------- 导出为 Markdown + JSON ---------- */
export async function buildExport(): Promise<{ md: string; json: string }> {
  const d = await getDb()
  const topics = await listTopics(), items = await classifiedItems(), qa = await listQADetail(), concepts = await listConceptsFull(), sources = await listSources()
  const byPath = new Map<string, typeof items>()
  for (const it of items) { const k = it.topic_path || '未归类'; if (!byPath.has(k)) byPath.set(k, []); byPath.get(k)!.push(it) }
  const L: string[] = [`# AI Reading Assistant 导出`, '', `导出时间：${new Date().toLocaleString('zh-CN')}`, '', `## 议题`, '']
  const emit = (path: string) => {
    const depth = path.split(' / ').length; const name = path.split(' / ').pop()!
    L.push(`${'#'.repeat(Math.min(6, depth + 1))} ${name}`, '')
    for (const it of byPath.get(path) ?? []) L.push(`> ${it.text.replace(/\n/g, ' ')}`, '', `- 类型：${it.label}　来源：《${it.source_title}》${it.created_at ? '　' + it.created_at.slice(0, 10) : ''}${it.note ? `\n- 笔记：${it.note}` : ''}`, '')
    byPath.delete(path)
  }
  ;[...topics].sort((a, b) => a.path.localeCompare(b.path)).forEach(t => emit(t.path))
  for (const p of [...byPath.keys()]) emit(p)
  L.push(`## 问答记录`, '')
  for (const q of qa) L.push(`### ${q.question}`, '', q.excerpt ? `> ${q.excerpt.replace(/\n/g, ' ')}` : '', `来源：《${q.source_title}》 · ${q.created_at.slice(0, 16).replace('T', ' ')}`, '', q.answer, '', '---', '')
  L.push(`## 概念库`, '', '| 概念 | 相关于 | 年份 | 关系 | 出处 | 来源书 |', '|---|---|---|---|---|---|')
  for (const c of concepts) L.push(`| ${c.name} | ${c.center_name} | ${c.year} | ${c.relation} | ${c.origin} | ${c.source_title} |`)
  L.push('', `## 书目`, '', ...sources.map(s => `- ${s.title}（${s.format}）`), '')
  const json = JSON.stringify({ exported_at: new Date().toISOString(), sources, topics, items, qa, concepts }, null, 2)
  return { md: L.join('\n'), json }
}

/* ---------- 全局概念图谱：汇总历次抽取与概念库 ---------- */
export interface GlobalNode { id: string; name: string; year: string; origin: string; degree: number; centers: number; sources: string[] }
export interface GlobalEdge { a: string; b: string; relation: string; strength: number; origin: string; source: string }
export async function globalConceptGraph(): Promise<{ nodes: GlobalNode[]; edges: GlobalEdge[] }> {
  const d = await getDb()
  const nodes = new Map<string, GlobalNode>(), edges = new Map<string, GlobalEdge>()
  const title = (anchorId: string | null) => { if (!anchorId) return ''; const r = d.exec('SELECT s.title FROM anchors a JOIN sources s ON s.id=a.source_id WHERE a.id=?', [anchorId]); return r[0]?.values[0]?.[0] ?? '' }
  const ensure = (name: string, year = '', origin = '', source = ''): GlobalNode => {
    let n = nodes.get(name)
    if (!n) { n = { id: name, name, year, origin, degree: 0, centers: 0, sources: [] }; nodes.set(name, n) }
    if (!n.year && year) n.year = year
    if (!n.origin && origin) n.origin = origin
    if (source && !n.sources.includes(source)) n.sources.push(source)
    return n
  }
  const link = (a: string, b: string, relation: string, strength: number, origin: string, source: string) => {
    if (!a || !b || a === b) return
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    const prev = edges.get(key)
    if (!prev) edges.set(key, { a, b, relation, strength, origin, source })
    else if (strength > prev.strength) edges.set(key, { ...prev, relation, strength, origin: origin || prev.origin })
    ensure(a).degree++; ensure(b).degree++
  }
  // 1) 历次抽取结果（含未存入概念库的）
  for (const v of d.exec("SELECT json, anchor_id FROM extractions WHERE kind='concepts' ORDER BY created_at")[0]?.values ?? []) {
    try {
      const g = JSON.parse(v[0]); const src = title(v[1])
      ensure(g.center, '', '', src).centers++
      for (const c of g.concepts ?? []) link(g.center, String(c.name), String(c.relation ?? '相关'), Number(c.strength) || 1, String(c.origin ?? ''), src)
    } catch { /* 跳过损坏记录 */ }
  }
  // 2) 概念库里手动存入的（center_name → name）
  for (const v of d.exec('SELECT name, center_name, year, relation, origin FROM concepts')[0]?.values ?? []) {
    if (v[1]) link(v[1], v[0], v[3] ?? '相关', 2, v[4] ?? '', '')
    else ensure(v[0], v[2] ?? '', v[4] ?? '')
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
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
