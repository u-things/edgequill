#!/usr/bin/env tsx
/**
 * Bot CLI for the write API.
 *
 *   CMS_URL=https://edgequill-dev.<account>.workers.dev CMS_TOKEN=cms_dev_... \
 *     npx tsx scripts/cms.ts draft --site timeofmeeting.com --slug holiday-hours --lang en --title "..." --body-file article.md
 *   npx tsx scripts/cms.ts upload --site timeofmeeting.com --slug holiday-hours --file cover.png --filename cover.png
 *   npx tsx scripts/cms.ts publish --id art_...
 *   npx tsx scripts/cms.ts list --site timeofmeeting.com --lang en
 *
 * Never publish unless a human owner has approved the draft.
 */
import { readFile } from "node:fs/promises";

function arg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx === -1 ? undefined : process.argv[idx + 1];
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing env var ${name}`);
    process.exit(1);
  }
  return value;
}

async function api(path: string, init: RequestInit = {}) {
  const base = requireEnv("CMS_URL").replace(/\/$/, "");
  const token = requireEnv("CMS_TOKEN");
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${base}${path}`, { ...init, headers });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep text
  }
  if (!response.ok) {
    console.error(JSON.stringify({ status: response.status, body }, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(body, null, 2));
}

async function draft() {
  const site = arg("--site");
  const slug = arg("--slug");
  const lang = arg("--lang") ?? "en";
  const title = arg("--title");
  const description = arg("--description") ?? "";
  const bodyFile = arg("--body-file");
  const id = arg("--id");
  if (!site || !slug || !title || !bodyFile) {
    console.error("draft requires --site --slug --title --body-file [--lang] [--id] [--description]");
    process.exit(1);
  }
  const body_md = await readFile(bodyFile, "utf8");
  if (id) {
    await api(`/v1/articles/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, description, body_md, slug, lang }),
    });
    return;
  }
  await api("/v1/articles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ site, slug, lang, title, description, body_md }),
  });
}

async function upload() {
  const site = arg("--site");
  const slug = arg("--slug");
  const filePath = arg("--file");
  const filename = arg("--filename");
  const alt = arg("--alt") ?? "";
  if (!site || !slug || !filePath) {
    console.error("upload requires --site --slug --file [--filename] [--alt]");
    process.exit(1);
  }
  const bytes = await readFile(filePath);
  const form = new FormData();
  form.set("site", site);
  form.set("slug", slug);
  form.set("alt", alt);
  if (filename) {
    form.set("filename", filename);
  }
  form.set("file", new File([bytes], filename ?? filePath.split("/").pop() ?? "image.png"));
  await api("/v1/media", { method: "POST", body: form });
}

async function publish() {
  if (process.env.CMS_PUBLISH_APPROVED !== "yes") {
    console.error("Refusing to publish: set CMS_PUBLISH_APPROVED=yes only after a human owner approved the draft.");
    process.exit(1);
  }
  const id = arg("--id");
  if (!id) {
    console.error("publish requires --id");
    process.exit(1);
  }
  await api(`/v1/articles/${id}/publish`, { method: "POST" });
}

async function list() {
  const site = arg("--site");
  const lang = arg("--lang");
  if (!site) {
    console.error("list requires --site [--lang]");
    process.exit(1);
  }
  const qs = new URLSearchParams({ site });
  if (lang) {
    qs.set("lang", lang);
  }
  await api(`/v1/articles?${qs}`);
}

const cmd = process.argv[2];
if (cmd === "draft") {
  await draft();
} else if (cmd === "upload") {
  await upload();
} else if (cmd === "publish") {
  await publish();
} else if (cmd === "list") {
  await list();
} else {
  console.error("Usage: cms draft|upload|publish|list");
  process.exit(1);
}
