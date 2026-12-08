-- 阶段 0 最小表结构（与方案文档 5.2 节对应，字段做了精简）
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  language TEXT,
  file_path TEXT,
  imported_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS anchors (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  anchor_type TEXT NOT NULL,
  value TEXT NOT NULL,
  text_excerpt TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS qa (
  id TEXT PRIMARY KEY,
  anchor_id TEXT REFERENCES anchors(id),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  model TEXT,
  mode TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS extractions (
  id TEXT PRIMARY KEY,
  anchor_id TEXT REFERENCES anchors(id),
  kind TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_ops (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  model TEXT,
  mode TEXT,
  ms INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  cfi TEXT NOT NULL,
  style TEXT NOT NULL,          -- highlight | underline
  color TEXT,
  text_excerpt TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS favorites (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  cfi TEXT NOT NULL,            -- EPUB CFI 或 page:N
  text_excerpt TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS translations (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  href TEXT NOT NULL,
  key TEXT NOT NULL,            -- href|正文哈希
  src TEXT NOT NULL,
  dst TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(source_id, key)
);
CREATE TABLE IF NOT EXISTS concepts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  center_name TEXT NOT NULL,    -- 作为哪个中心概念的相关概念被收录；自己作为中心时为 ''
  year TEXT,
  relation TEXT,
  origin TEXT,
  source_id TEXT,
  anchor_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(name, center_name)
);
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS topic_items (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  kind TEXT NOT NULL,           -- source | favorite | annotation | qa | concept
  ref_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  UNIQUE(topic_id, kind, ref_id)
);
