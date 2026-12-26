-- short-url (s.ohtoai.top) · 初始表结构（共用 D1：ohtoai-apps-db）
-- 迁移记录表：short_migrations（见 wrangler.toml）

CREATE TABLE IF NOT EXISTS short_links (
  code TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'sequence',
  rr_cursor INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS short_link_targets (
  link_code TEXT NOT NULL,
  idx INTEGER NOT NULL,
  url TEXT NOT NULL,
  expires_at INTEGER,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (link_code, idx)
);

CREATE TABLE IF NOT EXISTS short_access_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  ip TEXT,
  ua TEXT,
  referer TEXT,
  country TEXT,
  city TEXT,
  asn INTEGER,
  meta TEXT,
  target_idx INTEGER,
  accessed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_short_access_logs_code ON short_access_logs(code);

INSERT OR IGNORE INTO short_link_targets (link_code, idx, url, expires_at, max_uses, used_count, weight)
  SELECT code, 0, url, expires_at, max_uses, used_count, 1 FROM short_links;
