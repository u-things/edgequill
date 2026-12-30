import {
  getSiteByDomain,
  listArticle,
  publicArticle,
  type ArticleRow,
  type MediaRow,
} from "./db";
import { isSafeMediaKey } from "./images";

export async function listPublished(
  env: Env,
  siteDomain: string,
  lang: string,
  limit = 50,
  offset = 0,
) {
  const site = await getSiteByDomain(env.DB, siteDomain);
  if (!site) {
    return null;
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM articles
     WHERE site_id = ? AND lang = ? AND status = 'published'
     ORDER BY published_at DESC
     LIMIT ? OFFSET ?`,
  )
    .bind(site.id, lang, limit, offset)
    .all<ArticleRow>();
  return {
    site: site.domain,
    lang,
    cache_epoch: site.cache_epoch,
    articles: (results ?? []).map((row) => listArticle(row, site)),
  };
}

export async function getPublished(env: Env, siteDomain: string, slug: string, lang: string) {
  const site = await getSiteByDomain(env.DB, siteDomain);
  if (!site) {
    return null;
  }
  const row = await env.DB.prepare(
    `SELECT * FROM articles WHERE site_id = ? AND slug = ? AND lang = ? AND status = 'published'`,
  )
    .bind(site.id, slug, lang)
    .first<ArticleRow>();
  if (!row) {
    return null;
  }
  return publicArticle(row, site);
}

export async function getTranslations(env: Env, siteDomain: string, slug: string, lang: string) {
  const site = await getSiteByDomain(env.DB, siteDomain);
  if (!site) {
    return null;
  }
  const current = await env.DB.prepare(
    `SELECT * FROM articles WHERE site_id = ? AND slug = ? AND lang = ? AND status = 'published'`,
  )
    .bind(site.id, slug, lang)
    .first<ArticleRow>();
  if (!current) {
    return null;
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM articles WHERE translation_group = ? AND status = 'published' ORDER BY lang`,
  )
    .bind(current.translation_group)
    .all<ArticleRow>();
  return {
    translation_group: current.translation_group,
    cache_epoch: site.cache_epoch,
    translations: (results ?? []).map((row) => ({
      site: site.domain,
      slug: row.slug,
      lang: row.lang,
      title: row.title,
    })),
  };
}

export async function getMediaRecord(env: Env, key: string): Promise<MediaRow | null> {
  if (!isSafeMediaKey(key)) {
    return null;
  }
  return env.DB.prepare("SELECT * FROM media WHERE r2_key = ?").bind(key).first<MediaRow>();
}

// Responsive variants (<name>-600.png, <name>-800.png, <name>-1200.png) follow the
// visibility of their base image, so a srcset never points at a 404.
const VARIANT_RE = /^(.+)-(?:600|800|1200)(\.[a-z0-9]+)$/;

export async function mediaIsPublic(env: Env, media: MediaRow): Promise<boolean> {
  if (await mediaIsPublicKey(env, media.site_id, media.r2_key)) {
    return true;
  }
  const variant = VARIANT_RE.exec(media.r2_key);
  return variant ? mediaIsPublicKey(env, media.site_id, variant[1]! + variant[2]!) : false;
}

async function mediaIsPublicKey(env: Env, siteId: string, key: string): Promise<boolean> {
  const cover = await env.DB.prepare(
    `SELECT id FROM articles WHERE site_id = ? AND status = 'published' AND cover_key = ? LIMIT 1`,
  )
    .bind(siteId, key)
    .first();
  if (cover) {
    return true;
  }
  const mentioned = await env.DB.prepare(
    `SELECT id FROM articles
     WHERE site_id = ? AND status = 'published'
       AND (instr(body_md, ?) > 0 OR instr(rendered_html, ?) > 0)
     LIMIT 1`,
  )
    .bind(siteId, key, key)
    .first();
  return Boolean(mentioned);
}

export async function getSiteMeta(env: Env, siteDomain: string) {
  const site = await getSiteByDomain(env.DB, siteDomain);
  if (!site) {
    return null;
  }
  return {
    site: site.domain,
    languages: JSON.parse(site.languages) as string[],
    template_settings: JSON.parse(site.template_settings) as Record<string, unknown>,
    cache_epoch: site.cache_epoch,
  };
}
