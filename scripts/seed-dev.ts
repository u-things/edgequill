#!/usr/bin/env tsx
/**
 * Insert one test holiday article for timeofmeeting.com.
 * Dev only. Refuses to run when CMS_ENV is prod.
 *
 *   CMS_ENV=dev npx tsx scripts/seed-dev.ts [--remote]
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PRODUCT_NAME = "edgequill";

const env = process.env.CMS_ENV ?? "dev";
if (env !== "dev") {
  console.error("seed-dev refuses to run unless CMS_ENV=dev");
  process.exit(1);
}

const remote = process.argv.includes("--remote");
const body = readFileSync(new URL("../fixtures/holiday-test.md", import.meta.url), "utf8");
const html =
  "<p>Public holiday calendars change from year to year. This <strong>dev-only</strong> sample article exists so a site Worker can render a CMS post before real content is migrated.</p>" +
  "<h2>What to check</h2>\n<ul>\n<li>Title, description, and body come from the CMS</li>\n<li>The site template stays in the site repo</li>\n<li>Drafts stay unpublished until a publisher token is used</li>\n</ul>";
// The cover points at media uploaded to the dev bucket:
//   timeofmeeting.com/cms-holiday-fixture/cover.png and cover-600.png
const COVER_KEY = "timeofmeeting.com/cms-holiday-fixture/cover.png";
const now = new Date().toISOString();

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const sql = `
INSERT OR REPLACE INTO articles (
  id, site_id, slug, lang, translation_group, title, description, body_md, rendered_html,
  cover_key, status, published_at, updated_at, canonical
) VALUES (
  'art_dev_holiday_fixture',
  'site_timeofmeeting',
  'cms-holiday-fixture',
  'en',
  'timeofmeeting.com:cms-holiday-fixture',
  'Holiday calendar fixture',
  'Dev-only sample article for CMS integration tests.',
  ${sqlString(body)},
  ${sqlString(html)},
  ${sqlString(COVER_KEY)},
  'published',
  ${sqlString(now)},
  ${sqlString(now)},
  'https://timeofmeeting.com/blog/cms-holiday-fixture'
);
INSERT INTO revisions (id, article_id, version, snapshot_json, created_at, token_id)
SELECT 'rev_dev_holiday_fixture', 'art_dev_holiday_fixture', 1, '{}', ${sqlString(now)}, NULL
WHERE NOT EXISTS (SELECT 1 FROM revisions WHERE id = 'rev_dev_holiday_fixture');
`;

const args = ["wrangler", "d1", "execute", `${PRODUCT_NAME}-dev`, "--env", "dev", "--command", sql];
args.push(remote ? "--remote" : "--local");

const result = spawnSync("npx", args, { encoding: "utf8", stdio: "inherit" });
process.exit(result.status ?? 1);
