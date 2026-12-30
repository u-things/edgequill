import { Hono } from "hono";
import { PRODUCT_NAME } from "./product";
import {
  authenticate,
  canWriteSite,
  hasRole,
  parseBearer,
  touchToken,
} from "./auth";
import { writeAudit } from "./audit";
import {
  bumpCacheEpoch,
  getSiteByDomain,
  getSiteById,
  publicArticle,
  type ArticleRow,
  type TokenRow,
} from "./db";
import { newId, nowIso } from "./ids";
import { detectImage, isSafeMediaKey, MAX_UPLOAD_BYTES } from "./images";
import { renderMarkdown } from "./markdown";
import { sanitizeHtml } from "./sanitize";
import { PREVIEW_MAX_TTL_SECONDS, signPreview, verifyPreview } from "./preview";
import {
  getMediaRecord,
  getPublished,
  getSiteMeta,
  getTranslations,
  listPublished,
  mediaIsPublic,
} from "./reads";
import {
  articlePatchSchema,
  articleQuerySchema,
  articleWriteSchema,
  domainSchema,
  langSchema,
  listQuerySchema,
  mediaMetaSchema,
  previewCreateSchema,
  slugSchema,
} from "./schemas";

type Vars = { token: TokenRow };

export const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.use("*", async (c, next) => {
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  if (c.req.method === "OPTIONS") {
    return c.body(null, 204);
  }
  await next();
});

app.get("/health", (c) =>
  c.json({ ok: true, environment: c.env.ENVIRONMENT, service: PRODUCT_NAME }),
);

app.use("/internal/*", async (c, next) => {
  const host = new URL(c.req.url).hostname;
  if (host !== "cms.internal" || c.req.header("cf-connecting-ip")) {
    return c.json({ error: "not_found" }, 404);
  }
  await next();
});

app.get("/internal/sites/:site/meta", async (c) => {
  const site = domainSchema.safeParse(c.req.param("site"));
  if (!site.success) {
    return c.json({ error: "invalid_site" }, 400);
  }
  const meta = await getSiteMeta(c.env, site.data);
  if (!meta) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.json(meta);
});

app.get("/internal/sites/:site/articles", async (c) => {
  const parsed = listQuerySchema.safeParse({
    site: c.req.param("site"),
    lang: c.req.query("lang") ?? "en",
    limit: c.req.query("limit") ?? "50",
    offset: c.req.query("offset") ?? "0",
  });
  if (!parsed.success) {
    return c.json({ error: "invalid_query", details: parsed.error.flatten() }, 400);
  }
  const data = await listPublished(
    c.env,
    parsed.data.site,
    parsed.data.lang,
    parsed.data.limit,
    parsed.data.offset,
  );
  if (!data) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.json(data);
});

app.get("/internal/sites/:site/articles/:slug", async (c) => {
  const parsed = articleQuerySchema.safeParse({
    site: c.req.param("site"),
    slug: c.req.param("slug"),
    lang: c.req.query("lang") ?? "en",
  });
  if (!parsed.success) {
    return c.json({ error: "invalid_query" }, 400);
  }
  const article = await getPublished(c.env, parsed.data.site, parsed.data.slug, parsed.data.lang);
  if (!article) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.json(article);
});

app.get("/internal/sites/:site/articles/:slug/translations", async (c) => {
  const parsed = articleQuerySchema.safeParse({
    site: c.req.param("site"),
    slug: c.req.param("slug"),
    lang: c.req.query("lang") ?? "en",
  });
  if (!parsed.success) {
    return c.json({ error: "invalid_query" }, 400);
  }
  const data = await getTranslations(c.env, parsed.data.site, parsed.data.slug, parsed.data.lang);
  if (!data) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.json(data);
});

app.get("/internal/media/*", async (c) => {
  const key = c.req.path.replace(/^\/internal\/media\//, "");
  return serveMedia(c.env, key, true);
});

app.get("/media/*", async (c) => {
  const key = c.req.path.replace(/^\/media\//, "");
  return serveMedia(c.env, key, false);
});

app.get("/preview/:site/:slug", async (c) => {
  const site = domainSchema.safeParse(c.req.param("site"));
  const slug = slugSchema.safeParse(c.req.param("slug"));
  const lang = langSchema.safeParse(c.req.query("lang") ?? "en");
  const exp = Number(c.req.query("exp"));
  const sig = c.req.query("sig") ?? "";
  if (!site.success || !slug.success || !lang.success) {
    return previewDenied();
  }
  const ok = await verifyPreview(c.env.PREVIEW_HMAC_SECRET, site.data, slug.data, lang.data, exp, sig);
  if (!ok) {
    return previewDenied();
  }
  const siteRow = await getSiteByDomain(c.env.DB, site.data);
  if (!siteRow) {
    return previewDenied();
  }
  const article = await c.env.DB.prepare(
    "SELECT * FROM articles WHERE site_id = ? AND slug = ? AND lang = ?",
  )
    .bind(siteRow.id, slug.data, lang.data)
    .first<ArticleRow>();
  if (!article) {
    return previewDenied();
  }
  const html = `<!doctype html>
<html lang="${escapeHtml(article.lang)}">
<head>
  <meta charset="utf-8">
  <meta name="robots" content="noindex,nofollow">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Preview: ${escapeHtml(article.title)}</title>
  <style>
    body { font-family: Georgia, serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.6; }
    img, figure { max-width: 100%; }
    .center, figure.center { text-align: center; }
    figure { margin: 1.5rem 0; }
    figcaption { color: #555; font-size: 0.95rem; }
    .banner { background: #fff3cd; padding: 0.5rem 0.75rem; font-family: sans-serif; font-size: 0.9rem; }
  </style>
</head>
<body>
  <p class="banner">Draft preview · ${escapeHtml(article.status)} · noindex</p>
  <article>
    <h1>${escapeHtml(article.title)}</h1>
    <p>${escapeHtml(article.description)}</p>
    ${rewritePreviewMedia(sanitizeHtml(article.rendered_html), site.data, slug.data, lang.data, exp, sig)}
  </article>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
});

const writes = new Hono<{ Bindings: Env; Variables: Vars }>();

writes.use("*", async (c, next) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const bearer = parseBearer(c.req.header("authorization"));
  const rateKey = bearer ? `tok:${await hashKey(bearer)}` : `ip:${ip}`;
  const { success } = await c.env.WRITE_RATE_LIMITER.limit({ key: rateKey });
  if (!success) {
    return c.json({ error: "rate_limited" }, 429);
  }
  const token = await authenticate(c.env.DB, c.env.ENVIRONMENT, bearer);
  if (!token) {
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("token", token);
  await touchToken(c.env.DB, token.id, nowIso());
  await next();
});

writes.get("/articles", async (c) => {
  const token = c.get("token");
  const siteDomain = c.req.query("site");
  const lang = c.req.query("lang");
  if (!siteDomain || !domainSchema.safeParse(siteDomain).success) {
    return c.json({ error: "invalid_site" }, 400);
  }
  const site = await getSiteByDomain(c.env.DB, siteDomain);
  if (!site || !canWriteSite(token, site.id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const langFilter = lang && langSchema.safeParse(lang).success ? lang : null;
  const query = langFilter
    ? c.env.DB.prepare("SELECT * FROM articles WHERE site_id = ? AND lang = ? ORDER BY updated_at DESC").bind(
        site.id,
        langFilter,
      )
    : c.env.DB.prepare("SELECT * FROM articles WHERE site_id = ? ORDER BY updated_at DESC").bind(site.id);
  const { results } = await query.all<ArticleRow>();
  return c.json({
    articles: (results ?? []).map((row) => ({
      ...publicArticle(row, site),
      body_md: row.body_md,
    })),
  });
});

writes.post("/articles", async (c) => {
  const token = c.get("token");
  if (!hasRole(token, "editor")) {
    return c.json({ error: "forbidden" }, 403);
  }
  const body = await parseJsonBody(c);
  if (body === null) {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = articleWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  if (parsed.data.status === "approved" && !hasRole(token, "publisher")) {
    return c.json({ error: "forbidden" }, 403);
  }
  const site = await getSiteByDomain(c.env.DB, parsed.data.site);
  if (!site || !canWriteSite(token, site.id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (parsed.data.cover_key && !isSafeMediaKey(parsed.data.cover_key)) {
    return c.json({ error: "invalid_cover_key" }, 400);
  }
  const existing = await c.env.DB.prepare(
    "SELECT id FROM articles WHERE site_id = ? AND slug = ? AND lang = ?",
  )
    .bind(site.id, parsed.data.slug, parsed.data.lang)
    .first();
  if (existing) {
    return c.json({ error: "already_exists" }, 409);
  }
  const id = newId("art");
  const at = nowIso();
  const html = renderMarkdown(parsed.data.body_md);
  const status = parsed.data.status ?? "draft";
  const group = parsed.data.translation_group ?? `${site.domain}:${parsed.data.slug}`;
  await c.env.DB.prepare(
    `INSERT INTO articles (
      id, site_id, slug, lang, translation_group, title, description, body_md, rendered_html,
      cover_key, status, published_at, updated_at, canonical
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
  )
    .bind(
      id,
      site.id,
      parsed.data.slug,
      parsed.data.lang,
      group,
      parsed.data.title,
      parsed.data.description,
      parsed.data.body_md,
      html,
      parsed.data.cover_key ?? null,
      status,
      at,
      parsed.data.canonical ?? null,
    )
    .run();
  await saveRevision(c.env.DB, id, token.id);
  await writeAudit(c.env.DB, {
    tokenId: token.id,
    action: "article.create",
    target: id,
    detail: { site: site.domain, slug: parsed.data.slug, lang: parsed.data.lang },
  });
  const row = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  return c.json(publicArticle(row!, site), 201);
});

writes.patch("/articles/:id", async (c) => {
  const token = c.get("token");
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  if (!row) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!canWriteSite(token, row.site_id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const body = await parseJsonBody(c);
  if (body === null) {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = articlePatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  if (parsed.data.status === "approved" && !hasRole(token, "publisher")) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (row.status === "published" && !hasRole(token, "publisher")) {
    return c.json({ error: "forbidden" }, 403);
  }
  const data = parsed.data;
  const fields = [
    "slug",
    "lang",
    "translation_group",
    "title",
    "description",
    "body_md",
    "cover_key",
    "canonical",
    "status",
  ] as const;
  const changes: [string, string | null][] = [];
  for (const field of fields) {
    const value = data[field];
    if (value !== undefined) {
      changes.push([field, value]);
    }
  }
  if (data.cover_key && !isSafeMediaKey(data.cover_key)) {
    return c.json({ error: "invalid_cover_key" }, 400);
  }
  if (data.body_md !== undefined && data.body_md !== row.body_md) {
    changes.push(["rendered_html", renderMarkdown(data.body_md)]);
  }
  const at = nowIso();
  changes.push(["updated_at", at]);
  try {
    const assignments = changes.map(([field]) => field + " = ?").join(", ");
    await c.env.DB.prepare("UPDATE articles SET " + assignments + " WHERE id = ?")
      .bind(...changes.map(([, value]) => value), id)
      .run();
  } catch (err) {
    if (err instanceof Error && err.message.includes("UNIQUE")) {
      return c.json({ error: "already_exists" }, 409);
    }
    throw err;
  }
  await saveRevision(c.env.DB, id, token.id);
  if (row.status === "published") {
    await bumpCacheEpoch(c.env.DB, row.site_id, at);
  }
  await writeAudit(c.env.DB, { tokenId: token.id, action: "article.update", target: id });
  const site = await getSiteById(c.env.DB, row.site_id);
  const updated = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  return c.json(publicArticle(updated!, site!));
});

writes.post("/articles/:id/publish", async (c) => {
  const token = c.get("token");
  if (!hasRole(token, "publisher")) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  if (!row) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!canWriteSite(token, row.site_id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const at = nowIso();
  const html = renderMarkdown(row.body_md);
  await c.env.DB.prepare(
    `UPDATE articles SET status = 'published', rendered_html = ?, published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`,
  )
    .bind(html, at, at, id)
    .run();
  await saveRevision(c.env.DB, id, token.id);
  await bumpCacheEpoch(c.env.DB, row.site_id, at);
  await writeAudit(c.env.DB, { tokenId: token.id, action: "article.publish", target: id });
  const site = await getSiteById(c.env.DB, row.site_id);
  const updated = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  return c.json({
    article: publicArticle(updated!, site!),
    cache: { site: site!.domain, cache_epoch: site!.cache_epoch, purge: true },
  });
});

writes.post("/articles/:id/unpublish", async (c) => {
  const token = c.get("token");
  if (!hasRole(token, "publisher")) {
    return c.json({ error: "forbidden" }, 403);
  }
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  if (!row) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!canWriteSite(token, row.site_id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const at = nowIso();
  await c.env.DB.prepare(`UPDATE articles SET status = 'draft', updated_at = ? WHERE id = ?`).bind(at, id).run();
  await saveRevision(c.env.DB, id, token.id);
  await bumpCacheEpoch(c.env.DB, row.site_id, at);
  await writeAudit(c.env.DB, { tokenId: token.id, action: "article.unpublish", target: id });
  return c.json({ ok: true, id, status: "draft" });
});

writes.post("/preview-links", async (c) => {
  const token = c.get("token");
  const body = await parseJsonBody(c);
  if (body === null) {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = previewCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }
  const site = await getSiteByDomain(c.env.DB, parsed.data.site);
  if (!site || !canWriteSite(token, site.id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const article = await c.env.DB.prepare(
    "SELECT id FROM articles WHERE site_id = ? AND slug = ? AND lang = ?",
  )
    .bind(site.id, parsed.data.slug, parsed.data.lang)
    .first();
  if (!article) {
    return c.json({ error: "not_found" }, 404);
  }
  const ttl = parsed.data.ttl_seconds ?? PREVIEW_MAX_TTL_SECONDS;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const sig = await signPreview(
    c.env.PREVIEW_HMAC_SECRET,
    parsed.data.site,
    parsed.data.slug,
    parsed.data.lang,
    exp,
  );
  const url = new URL(c.req.url);
  const preview = `${url.origin}/preview/${parsed.data.site}/${parsed.data.slug}?lang=${parsed.data.lang}&exp=${exp}&sig=${sig}`;
  await writeAudit(c.env.DB, {
    tokenId: token.id,
    action: "preview.create",
    target: `${parsed.data.site}/${parsed.data.slug}/${parsed.data.lang}`,
    detail: { exp },
  });
  return c.json({ url: preview, exp, robots: "noindex" });
});

writes.post("/media", async (c) => {
  const token = c.get("token");
  const form = await c.req.formData();
  const parsed = mediaMetaSchema.safeParse({
    site: form.get("site"),
    slug: form.get("slug"),
    filename: form.get("filename") ?? (form.get("file") instanceof File ? (form.get("file") as File).name : ""),
    alt: form.get("alt") ?? "",
  });
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "missing_file" }, 400);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: "file_too_large", max_bytes: MAX_UPLOAD_BYTES }, 413);
  }
  const site = await getSiteByDomain(c.env.DB, parsed.data.site);
  if (!site || !canWriteSite(token, site.id)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return c.json({ error: "file_too_large", max_bytes: MAX_UPLOAD_BYTES }, 413);
  }
  const detected = detectImage(bytes);
  if (!detected) {
    return c.json({ error: "unsupported_or_invalid_image" }, 415);
  }
  const filename = normalizeFilename(parsed.data.filename, detected.ext);
  const key = `${site.domain}/${parsed.data.slug}/${filename}`;
  if (!isSafeMediaKey(key)) {
    return c.json({ error: "invalid_key" }, 400);
  }
  const at = nowIso();
  await c.env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType: detected.contentType },
  });
  const existing = await c.env.DB.prepare("SELECT id FROM media WHERE r2_key = ?").bind(key).first<{ id: string }>();
  const id = existing?.id ?? newId("med");
  if (existing) {
    await c.env.DB.prepare(
      `UPDATE media SET alt = ?, width = ?, height = ?, bytes = ?, content_type = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(parsed.data.alt, detected.width, detected.height, bytes.byteLength, detected.contentType, at, id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO media (id, r2_key, site_id, alt, width, height, bytes, content_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        key,
        site.id,
        parsed.data.alt,
        detected.width,
        detected.height,
        bytes.byteLength,
        detected.contentType,
        at,
        at,
      )
      .run();
  }
  await writeAudit(c.env.DB, {
    tokenId: token.id,
    action: "media.upload",
    target: key,
    detail: { bytes: bytes.byteLength, content_type: detected.contentType },
  });
  return c.json({
    id,
    key,
    alt: parsed.data.alt,
    width: detected.width,
    height: detected.height,
    bytes: bytes.byteLength,
    content_type: detected.contentType,
  });
});

app.route("/v1", writes);

app.get("/preview-media/*", async (c) => {
  const key = c.req.path.replace(/^\/preview-media\//, "");
  const site = domainSchema.safeParse(c.req.query("site"));
  const slug = slugSchema.safeParse(c.req.query("slug"));
  const lang = langSchema.safeParse(c.req.query("lang") ?? "en");
  const exp = Number(c.req.query("exp"));
  const sig = c.req.query("sig") ?? "";
  if (!site.success || !slug.success || !lang.success) {
    return previewDenied();
  }
  const ok = await verifyPreview(c.env.PREVIEW_HMAC_SECRET, site.data, slug.data, lang.data, exp, sig);
  if (!ok) {
    return previewDenied();
  }
  if (!key.startsWith(`${site.data}/${slug.data}/`)) {
    return previewDenied();
  }
  return serveMedia(c.env, key, true);
});

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  console.error(JSON.stringify({ event: "unhandled_error", message: err.message }));
  return c.json({ error: "internal_error" }, 500);
});

async function serveMedia(env: Env, key: string, internal: boolean): Promise<Response> {
  const media = await getMediaRecord(env, key);
  if (!media) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  if (!internal && !(await mediaIsPublic(env, media))) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const object = await env.MEDIA.get(media.r2_key);
  if (!object) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  return new Response(object.body, {
    headers: {
      "content-type": media.content_type,
      "cache-control": internal ? "private, max-age=60" : "public, max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}

async function saveRevision(db: D1Database, articleId: string, tokenId: string): Promise<void> {
  const row = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first<ArticleRow>();
  if (!row) {
    return;
  }
  const last = await db
    .prepare("SELECT MAX(version) AS version FROM revisions WHERE article_id = ?")
    .bind(articleId)
    .first<{ version: number | null }>();
  const version = (last?.version ?? 0) + 1;
  await db
    .prepare(
      "INSERT INTO revisions (id, article_id, version, snapshot_json, created_at, token_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(newId("rev"), articleId, version, JSON.stringify(row), nowIso(), tokenId)
    .run();
}

function previewDenied(): Response {
  return new Response("Preview unavailable", {
    status: 403,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
      "cache-control": "no-store",
    },
  });
}

async function parseJsonBody(c: { req: { json: () => Promise<unknown> } }): Promise<unknown | null> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

function normalizeFilename(filename: string, ext: string): string {
  const base =
    filename
      .replace(/\.[^.]+$/, "")
      .replace(/\.\./g, "-")
      .replace(/^\.+/, "")
      .replace(/[^a-zA-Z0-9._-]/g, "-") || "image";
  return `${base}.${ext === "jpg" ? "jpg" : ext}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rewritePreviewMedia(
  html: string,
  site: string,
  slug: string,
  lang: string,
  exp: number,
  sig: string,
): string {
  const qs = `site=${encodeURIComponent(site)}&slug=${encodeURIComponent(slug)}&lang=${encodeURIComponent(lang)}&exp=${exp}&sig=${sig}`;
  return html.replace(/(src|href)="\/media\/([^"]+)"/g, `$1="/preview-media/$2?${qs}"`);
}

async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
