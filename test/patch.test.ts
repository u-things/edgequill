import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { ArticleRow } from "../src/db";
import { api, authHeaders, insertToken, SITE } from "./helpers";

const raw = "cms_dev_patch_" + "a".repeat(40);

function send(method: string, path: string, body?: unknown) {
  return api(path, {
    method,
    headers: authHeaders(raw, { "content-type": "application/json" }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function create(slug: string): Promise<string> {
  const res = await send("POST", "/v1/articles", {
    site: SITE,
    slug,
    lang: "en",
    title: "Original title",
    description: "Original description",
    translation_group: "original-group",
    body_md: "Original **body**",
    cover_key: SITE + "/" + slug + "/cover.png",
    canonical: "https://timeofmeeting.com/blog/" + slug,
    status: "approved",
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function stored(id: string): Promise<ArticleRow> {
  const row = await env.DB.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first<ArticleRow>();
  return row!;
}

function content(row: ArticleRow) {
  const copy: Partial<ArticleRow> = { ...row };
  delete copy.updated_at;
  return copy;
}

describe("PATCH /v1/articles/:id", () => {
  beforeAll(async () => {
    await insertToken({ raw, role: "publisher" });
  });

  it("keeps every omitted field and does not re-render unchanged markdown", async () => {
    const id = await create("patch-keep");
    await env.DB.prepare("UPDATE articles SET rendered_html = ? WHERE id = ?").bind("<p>Stored HTML</p>", id).run();
    const before = await stored(id);

    const empty = await send("PATCH", "/v1/articles/" + id, {});
    expect(empty.status).toBe(200);
    expect(content(await stored(id))).toEqual(content(before));

    const titled = await send("PATCH", "/v1/articles/" + id, { title: "New title" });
    expect(titled.status).toBe(200);
    expect(content(await stored(id))).toEqual({ ...content(before), title: "New title" });
    const payload = (await titled.json()) as { description: string; rendered_html: string };
    expect(payload.description).toBe("Original description");
    expect(payload.rendered_html).toBe("<p>Stored HTML</p>");

    const same = await send("PATCH", "/v1/articles/" + id, { body_md: "Original **body**" });
    expect(same.status).toBe(200);
    expect((await stored(id)).rendered_html).toBe("<p>Stored HTML</p>");
  });

  it("keeps the description when only another optional field changes", async () => {
    const id = await create("patch-other");
    const before = await stored(id);
    const res = await send("PATCH", "/v1/articles/" + id, { translation_group: "new-group" });
    expect(res.status).toBe(200);
    expect(content(await stored(id))).toEqual({ ...content(before), translation_group: "new-group" });
  });

  it("clears fields when an empty string or null is sent explicitly", async () => {
    const id = await create("patch-clear");
    const before = await stored(id);
    const res = await send("PATCH", "/v1/articles/" + id, {
      description: "",
      cover_key: null,
      canonical: null,
    });
    expect(res.status).toBe(200);
    expect(content(await stored(id))).toEqual({
      ...content(before),
      description: "",
      cover_key: null,
      canonical: null,
    });

    const second = await create("patch-clear-cover-empty");
    const emptyCover = await send("PATCH", "/v1/articles/" + second, { cover_key: "" });
    expect(emptyCover.status).toBe(200);
    expect((await stored(second)).cover_key).toBe("");
  });

  it("rejects clearing fields that do not allow it and leaves the article unchanged", async () => {
    const id = await create("patch-reject");
    const before = await stored(id);
    for (const body of [{ description: null }, { title: "" }, { body_md: "" }, { canonical: "" }, { translation_group: null }]) {
      const res = await send("PATCH", "/v1/articles/" + id, body);
      expect(res.status).toBe(400);
    }
    expect(await stored(id)).toEqual(before);
  });

  it("re-renders HTML when the markdown changes", async () => {
    const id = await create("patch-render");
    const res = await send("PATCH", "/v1/articles/" + id, { body_md: "Changed **body**" });
    expect(res.status).toBe(200);
    const after = await stored(id);
    expect(after.body_md).toBe("Changed **body**");
    expect(after.rendered_html).toContain("Changed <strong>body</strong>");
    expect(after.description).toBe("Original description");
  });

  it("still defaults the description to empty when creating an article", async () => {
    const res = await send("POST", "/v1/articles", {
      site: SITE,
      slug: "patch-create-default",
      lang: "en",
      title: "No description",
      body_md: "Body",
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { description: string }).description).toBe("");
  });
});
