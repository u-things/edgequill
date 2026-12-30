# Agent rules for Edgequill

This repository is a publishing backend. It stores structure and article records. It is not a site theme, page builder, or admin UI.

Read `README.md` first, especially **For AI agents**, **Auth and tokens**, and **CLI**.

## Hard rules

1. Never publish or unpublish unless a human owner has approved that exact article. The CLI refuses `publish` unless `CMS_PUBLISH_APPROVED=yes`.
2. Never mint, print, copy, or commit production tokens into chat, git, tickets, or site repos.
3. Never use a `cms_dev_…` token against prod, or a `cms_prod_…` token against dev. Tokens are environment-prefixed and stored in separate D1 databases.
4. Never deploy from this repo unless the owner asked. Provisioning is a human step after review.
5. Never put article bodies in this repo except the documented **dev-only** fixture under `fixtures/`.
6. Never add an admin UI, login page, comments, user accounts, or a theming engine in v1.
7. Never weaken sanitization, upload magic-byte checks, CORS closure, or preview `noindex`.
8. Dev is not a fallback for prod. If prod is down, sites serve the last good cached copy (stale-if-error) and may keep static files until the CMS is proven.

## Default workflow for content bots

1. `draft` or `PATCH` an article. Leave status as `draft`.
2. `upload` images if needed (PNG/JPG/WebP, max 5 MB).
3. Create a signed preview link and send it to the owner.
4. Stop. Wait for explicit approval.
5. Only then run `publish` with `CMS_PUBLISH_APPROVED=yes`.

## Commands

```bash
npm test
npm run typecheck
npm run lint

CMS_ENV=dev npm run token:mint -- --name bot --role editor --site example.com
CMS_URL=... CMS_TOKEN=... npm run cms -- draft --site example.com --slug hello --lang en --title "Hello" --body-file article.md
CMS_URL=... CMS_TOKEN=... npm run cms -- upload --site example.com --slug hello --file cover.png --filename cover.png
CMS_URL=... CMS_TOKEN=... npm run cms -- list --site example.com --lang en
```

Write API base path: `/v1`. Internal reads: `/internal/...` via a site Worker service binding.

## Rename

The product identifier lives in `package.json` `"name"` and `src/product.ts` `PRODUCT_NAME`. Keep those two in sync if the project is renamed.
