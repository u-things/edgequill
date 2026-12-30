agent-first headless CMS for Cloudflare Workers, D1 and R2

<p align="center">
  <img src="docs/images/hero-title.png" alt="Edgequill: agent-first publishing for Cloudflare Workers, D1 and R2" width="960">
</p>

<p align="center">
  <img src="docs/images/logo-mark.png" alt="Edgequill quill logo" width="96">
</p>

<p align="center">Built by <a href="https://u-things.com">U-Things</a></p>

# Edgequill

Edgequill is a small headless CMS. Agents and people write drafts through a token API. A person reviews a signed preview. After approval, a publisher token publishes the article. Your site keeps its own templates and reads the published HTML.

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/u-things/edgequill">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare">
  </a>
</p>

Edgequill is not affiliated with Cloudflare.

## Scope

### What it is

- A write API for drafts, media, and signed preview links
- A publish step that only a publisher token can run
- Article records in D1 and images in R2
- A read path that a site Worker calls through a service binding
- Markdown rendered and sanitized when an article is saved

### What it is NOT

- No admin UI in v1, and no login page
- No page builder
- No comments, user accounts, or marketplace
- No theming engine: each site owns its own template
- Not a public multi-tenant SaaS
- Dev is not a standby for prod (see Environments)

## How publishing works

<p align="center">
  <img src="docs/images/flow.png" alt="Agent drafts content, a human approves via preview link, the article is published to D1 and R2, and the site serves it from the edge cache" width="960">
</p>

1. An agent or editor creates a draft.
2. A human opens a signed preview link and approves the draft.
3. A publisher token publishes it. The article and its images stay in D1 and R2.
4. The site Worker reads the published article and serves it in the site's own template.

## Architecture

```mermaid
flowchart LR
  Agent["Agents and CLI"] -->|"Bearer token over HTTPS"| Write["Edgequill write API"]
  Owner["Owner"] -->|"signed preview URL"| Preview["Preview HTML, noindex"]
  Site["Site Worker"] -->|"service binding"| Read["Internal reads"]
  Write --> D1[("D1: articles, tokens, audit")]
  Write --> R2[("R2 media")]
  Read --> D1
  Read --> R2
  Preview --> D1
  Cron["Nightly cron"] --> Backup["Copy new or changed objects"]
  R2 --> Backup
  Backup --> R2B[("R2 backup bucket")]
  Site --> Cache["Edge cache and stale-if-error"]
```

- **Writes** use HTTPS and a bearer token. There is no browser session.
- **Reads** used by sites go Worker-to-Worker through a service binding.
- **Markdown** is rendered and sanitized at save time. Sites inject `rendered_html`.
- **Cache** lives in the site Worker. Publish bumps `sites.cache_epoch` so clients refresh.

## Quick start

Requirements: Node.js 22+, a Cloudflare account, and Wrangler logged in.

```bash
npm install
cp .dev.vars.example .dev.vars   # then put a long random PREVIEW_HMAC_SECRET in .dev.vars
npx wrangler d1 migrations apply edgequill-dev --env dev --local
CMS_ENV=dev npm run seed:dev
npx wrangler dev --env dev
```

Mint a local token. It is printed once:

```bash
CMS_ENV=dev npm run token:mint -- --name local-bot --role publisher --site timeofmeeting.com
```

Do not deploy until the D1 ids in `wrangler.jsonc` are real. See Setup.

## API

Base URL is the Worker for that environment. CORS is closed: browser pages on other origins cannot call the write API.

### Public and preview

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/health` | none | Liveness and environment name |
| `GET` | `/preview/:site/:slug?lang&exp&sig` | HMAC | Draft preview, `noindex` |
| `GET` | `/preview-media/*` | HMAC | Images for a preview |
| `GET` | `/media/*` | none | Only media used by a published article, including `-600`, `-800`, and `-1200` variants of that image |

### Internal reads (site Worker service binding)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/internal/sites/:site/meta` | Languages, template settings, `cache_epoch` |
| `GET` | `/internal/sites/:site/articles?lang&limit&offset` | Published list for index, sitemap, RSS |
| `GET` | `/internal/sites/:site/articles/:slug?lang` | One published article, includes `rendered_html` |
| `GET` | `/internal/sites/:site/articles/:slug/translations?lang` | Published translations |
| `GET` | `/internal/media/*` | Media bytes for the site Worker, including unpublished media |

RPC equivalents are on the `CmsReads` WorkerEntrypoint: `listPublished`, `getPublished`, `getTranslations`, `getMedia`, `getSiteMeta`.

### Write API (`Authorization: Bearer <token>`)

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| `GET` | `/v1/articles?site&lang` | editor | Includes drafts |
| `POST` | `/v1/articles` | editor | Create draft, or `approved` if the token is a publisher |
| `PATCH` | `/v1/articles/:id` | editor | Update only the fields sent. Omitted fields stay unchanged. Send an empty string for `description`, or `null` for `cover_key` or `canonical`, to clear them. HTML is re-rendered only when `body_md` changes. Published rows need a publisher |
| `POST` | `/v1/articles/:id/publish` | publisher | Sets published and bumps the cache epoch |
| `POST` | `/v1/articles/:id/unpublish` | publisher | Back to draft and bumps the cache epoch |
| `POST` | `/v1/media` | editor | `multipart/form-data`: `site`, `slug`, `file`, `filename`, `alt` |
| `POST` | `/v1/preview-links` | editor | Signed URL, default TTL 7 days |

## Tokens

- Roles are `editor` and `publisher`. An editor can write drafts, upload media, and create preview links. A publisher can also approve, publish, and unpublish.
- Tokens look like `cms_dev_<hex>` or `cms_prod_<hex>`.
- Only the SHA-256 hash is stored. Minting prints the raw token once.
- The compare is constant-time. Revocation sets `revoked_at`, and revoked tokens fail closed.
- A token is scoped to one site, or to all sites when `site_id` is null.
- A token whose prefix or stored `environment` does not match the Worker `ENVIRONMENT` is rejected.
- Write routes are rate-limited to 60 requests per 60 seconds per token or IP, per Cloudflare location.
- Every successful write inserts an `audit_log` row.

Mint and revoke:

```bash
CMS_ENV=dev npm run token:mint -- --name bot --role editor --site timeofmeeting.com
CMS_ENV=dev npm run token:mint -- --name owner --role publisher --all-sites --remote
CMS_ENV=prod npm run token:revoke -- --id tok_... --remote
```

## Signed previews

Editors and publishers request `POST /v1/preview-links`. The Worker returns an HMAC-SHA256 URL that expires, with a maximum of 7 days. The HTML page and error responses send `X-Robots-Tag: noindex, nofollow` and a robots meta tag. Preview images use the same signature. No login is required, so the owner can open the link on a tablet.

The secret is `PREVIEW_HMAC_SECRET`. Use a different value in dev and prod, and never commit it.

## Data model

| Table | Purpose |
| --- | --- |
| `sites` | Domain, languages JSON, template settings JSON, `cache_epoch` |
| `articles` | Site, slug, lang, translation group, markdown, sanitized HTML, cover key, `draft`, `approved`, or `published`, timestamps, canonical |
| `revisions` | Saved versions of an article; `was_published` marks versions that were published. Older unpublished versions can be removed according to [Configuration](#configuration) |
| `media` | R2 key, site, alt, width, height, bytes, content type |
| `api_tokens` | SHA-256 hash only, site scope or all sites, role, environment, revocation |
| `audit_log` | Token id, action, target, time |
| `backup_objects` | Last backed-up etag per media key |

Unique article key: `(site, slug, lang)`.

## Site client

Copy `packages/cms-client/src/index.ts` into a site Worker, or import it if you vendor this repo. Bind the CMS Worker:

```jsonc
// site wrangler.jsonc
{
  "services": [{ "binding": "CMS", "service": "edgequill-prod" }]
}
```

```ts
import { createCmsClient } from "./cms-client";

const cms = createCmsClient({
  cms: env.CMS,
  site: "timeofmeeting.com",
  cache: caches.default,
});

const article = await cms.getPublished("some-slug", "en");
// inject article.rendered_html into the site's own template
```

1. Serve a fresh cache entry for `ttlSeconds` (default 30).
2. Otherwise read the CMS. On success, replace the cache.
3. If the CMS errors or is unreachable, serve the last good copy for up to `staleIfErrorSeconds` (default 7 days).
4. On publish or unpublish, the CMS increments `cache_epoch`. The next client read sees the new epoch after the TTL, or immediately if the site calls `client.purge(...)`.

A site can also serve CMS images on its own domain by proxying `GET` and `HEAD` `/media/*` to the CMS `/media/*` endpoint through the same binding. Keep that proxy on the public media endpoint, not `/internal/media/*`.

## For AI agents

Read [AGENTS.md](AGENTS.md). Then use the CLI or the write API.

```bash
export CMS_URL=https://edgequill-dev.<subdomain>.workers.dev
export CMS_TOKEN=cms_dev_...

npm run cms -- draft --site timeofmeeting.com --slug holiday-hours --lang en \
  --title "Holiday hours" --body-file ./holiday.md
npm run cms -- upload --site timeofmeeting.com --slug holiday-hours \
  --file ./cover.png --filename cover.png --alt "Cover"
npm run cms -- list --site timeofmeeting.com --lang en
# publish only after approval:
CMS_PUBLISH_APPROVED=yes npm run cms -- publish --id art_...
```

1. Confirm `CMS_URL` matches the intended environment, and that `CMS_TOKEN` has the matching `cms_dev_` or `cms_prod_` prefix.
2. Create or update a draft. Leave it unpublished.
3. Upload media with `POST /v1/media`.
4. Request a preview with `POST /v1/preview-links` and give the URL to the owner.
5. Never publish without explicit human approval. The CLI refuses `publish` unless `CMS_PUBLISH_APPROVED=yes`.
6. Do not copy tokens into a site repository. Do not call prod with a dev token.

Markdown images:

- `![alt](site/slug/file.png)` inline
- `![alt](site/slug/file.png "center")` centered
- `![caption](site/slug/file.png "figure")` figure
- `![caption](site/slug/file.png "figure center")` centered figure

Uploads: PNG, JPEG, and WebP only. Magic bytes are checked. Maximum size is 5 MB. Keys look like `<site>/<slug>/cover.png`. Upload `cover-600.png` yourself if the template wants a smaller cover. This Worker does not resize images.

Dev fixture, never against prod:

```bash
CMS_ENV=dev npm run seed:dev
```

## How it differs from Cloudflare's EmDash

[EmDash](https://blog.cloudflare.com/emdash-wordpress/) is Cloudflare's open-source CMS, written in TypeScript and built around Astro, with an admin interface and sandboxed plugins. Edgequill is smaller and headless: it stores articles and media, exposes a token API, and leaves the page templates in your own site. It does not include an admin UI or a plugin system.

## Configuration

Set Worker variables and bindings in `wrangler.jsonc`. Each named environment has its own `vars` block, so configure the environment you deploy.

| Name | Type | Default | Meaning |
| --- | --- | --- | --- |
| `DB` | D1 binding | Separate database per environment | Stores sites, articles, revisions, media records, tokens, and audit logs |
| `MEDIA` | R2 binding | Separate private bucket per environment | Stores uploaded images |
| `MEDIA_BACKUP` | R2 binding | Separate private bucket per environment | Stores nightly copies of media |
| `WRITE_RATE_LIMITER` | Rate limit binding | 60 requests per 60 seconds | Limits requests to the write API |
| `ENVIRONMENT` | Variable | `dev` at the top level and in `env.dev`; `prod` in `env.prod` | Selects the environment. Tokens from another environment are rejected |
| `PREVIEW_HMAC_SECRET` | Secret | None, required | Signs and verifies preview links. Set a different secret for each environment |
| `AUDIT_LOG_RETENTION_DAYS` | Variable | `365` at the top level and in `env.dev`; unset in `env.prod` | Deletes audit log entries older than this many days. Set to `0` to keep them forever |
| `REVISION_RETENTION_DAYS` | Variable | `0` at the top level and in `env.dev`; unset in `env.prod` | When greater than `0`, deletes old article revisions that are safe to remove. The default keeps all revisions forever |

The CLI and maintenance scripts use these local environment variables:

| Name | Default | Meaning |
| --- | --- | --- |
| `CMS_URL` | None, required by the CLI | URL of the Edgequill Worker that the CLI calls |
| `CMS_TOKEN` | None, required by the CLI | Bearer token used by the CLI |
| `CMS_PUBLISH_APPROVED` | Unset | Set to `yes` only after a person approves publishing. The CLI refuses to publish otherwise |
| `CMS_ENV` | Required by the token script; `dev` for `npm run seed:dev` | Selects the environment for token management and seeding. The seed script refuses to run against prod |

### Retention and safety

Both cleanups run as part of the existing nightly cron, which also backs up media. No extra schedule is needed.

Both retention settings must be whole numbers of days, 0 or greater. `0` turns a cleanup off. If a variable is not set, that cleanup also does nothing. If a value is invalid, for example `-1`, `1.5`, `abc`, or an empty string, Edgequill logs a warning and skips that cleanup. The other cleanup still runs.

To keep article history for a limited time, change `REVISION_RETENTION_DAYS`. Revision cleanup deletes only old drafts and approved revisions that were never published. **It always keeps the current version of every article and every version that was ever published**, even after the article is unpublished. This means you can always see what your readers saw before, and the latest saved version is never lost. Older revisions whose publication status is unknown are also kept. Deleted rows cannot be restored by Edgequill itself.

Each cleanup deletes up to 500 rows per query and runs at most 10 queries per night. Any remaining rows are handled on the following nights. Each run logs the number of deleted rows, without article content.

Apply all D1 migrations, including `migrations/0002_revision_published_marker.sql`, before deploying this version.

## Backups

A cron trigger (`0 3 * * *` UTC) copies new or changed R2 objects to the environment backup bucket under `snapshots/<yyyy-mm-dd>/<original-key>`. Unchanged etags are skipped.

After the backup bucket exists, add an R2 bucket-lock rule so snapshots cannot be deleted or overwritten for the retention window you choose:

```bash
npx wrangler r2 bucket lock add edgequill-media-backup-prod --retention-days 90
```

Do not lock the live media bucket. Dated snapshot keys exist so a lock on the backup bucket does not block the next night's copy of a changed file.

D1 has Time Travel. Export D1 separately if you want an offline SQL dump.

## Environments

`wrangler.jsonc` defines `env.dev` and `env.prod`:

| | dev | prod |
| --- | --- | --- |
| Worker | `edgequill-dev` | `edgequill-prod` |
| D1 | `edgequill-dev` | `edgequill-prod` |
| Media bucket | `edgequill-media-dev` | `edgequill-media-prod` |
| Backup bucket | `edgequill-media-backup-dev` | `edgequill-media-backup-prod` |
| Bindings | `DB`, `MEDIA`, `MEDIA_BACKUP` | `DB`, `MEDIA`, `MEDIA_BACKUP` |
| Token prefix | `cms_dev_` | `cms_prod_` |
| HMAC secret | distinct | distinct |

Always pass `--env dev` or `--env prod`. Do not deploy the unnamed root Worker. Placeholder database ids must be replaced after `wrangler d1 create`.

**Dev is not a fallback for prod.** If prod fails, site Workers keep serving the last good cached CMS response. Static files in each site repo stay as a second fallback until the CMS is proven. Pointing a prod site at the dev Worker would mix unpublished tests with live traffic and is unsupported.

## Setup

Replace TODOs in `wrangler.jsonc` after the create commands print real ids.

```bash
# Dev
npx wrangler d1 create edgequill-dev
npx wrangler r2 bucket create edgequill-media-dev
npx wrangler r2 bucket create edgequill-media-backup-dev
npx wrangler d1 migrations apply edgequill-dev --env dev --remote
npx wrangler secret put PREVIEW_HMAC_SECRET --env dev
npx wrangler deploy --env dev

# Prod (separate everything)
npx wrangler d1 create edgequill-prod
npx wrangler r2 bucket create edgequill-media-prod
npx wrangler r2 bucket create edgequill-media-backup-prod
npx wrangler r2 bucket lock add edgequill-media-backup-prod --retention-days 90
npx wrangler d1 migrations apply edgequill-prod --env prod --remote
npx wrangler secret put PREVIEW_HMAC_SECRET --env prod
npx wrangler deploy --env prod
```

Then mint tokens per environment and bind each site Worker to the matching CMS Worker name (`edgequill-dev` or `edgequill-prod`).

## Security notes

- The write API is token-only. Hashes are stored at rest, compares are constant-time, and tokens can be revoked.
- CORS is closed by default. There is no cookie auth.
- The HTML sanitizer allowlists tags and attributes, and drops `javascript:` URLs, scripts, and event handlers.
- Uploads are checked by magic bytes, not by `Content-Type`.
- Preview links expire and are `noindex`.
- Secrets come only from Wrangler secrets or `.dev.vars`, which is gitignored.
- Writes are rate-limited and recorded in the audit log.
- Service bindings keep site reads off the public internet. Published content is still public once a site renders it.

## Roadmap

- Optional admin UI behind Cloudflare Access, not in v1
- Per-site language lists beyond the English default
- Cover image variants uploaded by the client
- Stronger cache purge hooks from the CMS to each site Worker
- Other hosts later, beyond Cloudflare Workers, D1, and R2

## License

MIT. See [LICENSE](LICENSE). Copyright U-Things.

Built by U-Things.
