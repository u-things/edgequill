import { sanitizeHtml } from "./sanitize";

export type SiteRow = {
  id: string;
  domain: string;
  languages: string;
  template_settings: string;
  cache_epoch: number;
  created_at: string;
  updated_at: string;
};

export type ArticleRow = {
  id: string;
  site_id: string;
  slug: string;
  lang: string;
  translation_group: string;
  title: string;
  description: string;
  body_md: string;
  rendered_html: string;
  cover_key: string | null;
  status: "draft" | "approved" | "published";
  published_at: string | null;
  updated_at: string;
  canonical: string | null;
};

export type TokenRow = {
  id: string;
  name: string;
  token_hash: string;
  token_hint: string;
  site_id: string | null;
  role: "editor" | "publisher";
  environment: "dev" | "prod";
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};

export type MediaRow = {
  id: string;
  r2_key: string;
  site_id: string;
  alt: string;
  width: number | null;
  height: number | null;
  bytes: number;
  content_type: string;
  created_at: string;
  updated_at: string;
};

export async function getSiteByDomain(db: D1Database, domain: string): Promise<SiteRow | null> {
  return db.prepare("SELECT * FROM sites WHERE domain = ?").bind(domain).first<SiteRow>();
}

export async function getSiteById(db: D1Database, id: string): Promise<SiteRow | null> {
  return db.prepare("SELECT * FROM sites WHERE id = ?").bind(id).first<SiteRow>();
}

export async function bumpCacheEpoch(db: D1Database, siteId: string, updatedAt: string): Promise<void> {
  await db
    .prepare("UPDATE sites SET cache_epoch = cache_epoch + 1, updated_at = ? WHERE id = ?")
    .bind(updatedAt, siteId)
    .run();
}

export function publicArticle(row: ArticleRow, site: SiteRow) {
  return {
    id: row.id,
    site: site.domain,
    slug: row.slug,
    lang: row.lang,
    translation_group: row.translation_group,
    title: row.title,
    description: row.description,
    rendered_html: sanitizeHtml(row.rendered_html),
    cover_key: row.cover_key,
    status: row.status,
    published_at: row.published_at,
    updated_at: row.updated_at,
    canonical: row.canonical,
    cache_epoch: site.cache_epoch,
  };
}

export function listArticle(row: ArticleRow, site: SiteRow) {
  return {
    id: row.id,
    site: site.domain,
    slug: row.slug,
    lang: row.lang,
    translation_group: row.translation_group,
    title: row.title,
    description: row.description,
    cover_key: row.cover_key,
    published_at: row.published_at,
    updated_at: row.updated_at,
    canonical: row.canonical,
    cache_epoch: site.cache_epoch,
  };
}
