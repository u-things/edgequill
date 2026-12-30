-- Edgequill schema. Structure only; article content is never stored in this repo.

CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  languages TEXT NOT NULL,
  template_settings TEXT NOT NULL DEFAULT '{}',
  cache_epoch INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  slug TEXT NOT NULL,
  lang TEXT NOT NULL,
  translation_group TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL,
  rendered_html TEXT NOT NULL,
  cover_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'published')),
  published_at TEXT,
  updated_at TEXT NOT NULL,
  canonical TEXT,
  UNIQUE (site_id, slug, lang)
);

CREATE TABLE revisions (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id),
  version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  token_id TEXT,
  UNIQUE (article_id, version)
);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL UNIQUE,
  site_id TEXT NOT NULL REFERENCES sites(id),
  alt TEXT NOT NULL DEFAULT '',
  width INTEGER,
  height INTEGER,
  bytes INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  site_id TEXT REFERENCES sites(id),
  role TEXT NOT NULL CHECK (role IN ('editor', 'publisher')),
  environment TEXT NOT NULL CHECK (environment IN ('dev', 'prod')),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  token_id TEXT,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE backup_objects (
  r2_key TEXT PRIMARY KEY,
  etag TEXT NOT NULL,
  copied_at TEXT NOT NULL
);

CREATE INDEX idx_articles_site_lang_status ON articles (site_id, lang, status, published_at);
CREATE INDEX idx_articles_translation_group ON articles (translation_group);
CREATE INDEX idx_revisions_article ON revisions (article_id, version);
CREATE INDEX idx_media_site ON media (site_id);
CREATE INDEX idx_audit_created ON audit_log (created_at);
CREATE INDEX idx_tokens_hash ON api_tokens (token_hash);

-- Known U-Things sites (structure). Languages default to English; update per site as needed.
INSERT INTO sites (id, domain, languages, template_settings, cache_epoch, created_at, updated_at) VALUES
  ('site_timeofmeeting', 'timeofmeeting.com', '["en"]', '{}', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  ('site_elninotrack', 'elninotrack.com', '["en"]', '{}', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  ('site_onetapqr', 'onetapqr.com', '["en"]', '{}', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  ('site_uthings', 'u-things.com', '["en"]', '{}', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  ('site_carloanmath', 'carloanmath.com', '["en"]', '{}', 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');
