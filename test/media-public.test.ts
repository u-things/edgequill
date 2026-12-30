import { describe, expect, it } from "vitest";
import { api, authHeaders, insertToken, PNG_1X1, SITE } from "./helpers";

async function upload(raw: string, slug: string, filename: string) {
  const form = new FormData();
  form.set("site", SITE);
  form.set("slug", slug);
  form.set("filename", filename);
  form.set("alt", filename);
  form.set("file", new File([PNG_1X1], filename, { type: "image/png" }));
  const res = await api("/v1/media", { method: "POST", headers: authHeaders(raw), body: form });
  expect(res.status).toBe(200);
}

describe("public media variants", () => {
  it("serves a -600 cover variant when the base cover is on a published article", async () => {
    const raw = "cms_dev_media_variant_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii";
    await insertToken({ raw, role: "publisher" });
    await upload(raw, "variant-cover", "cover.png");
    await upload(raw, "variant-cover", "cover-600.png");
    await upload(raw, "variant-cover", "secret.png");

    const created = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "variant-cover",
        lang: "en",
        title: "Variant cover",
        description: "Cover variant",
        body_md: "No inline image.",
        cover_key: SITE + "/variant-cover/cover.png",
      }),
    });
    expect(created.status).toBe(201);
    const article = (await created.json()) as { id: string };

    const before = await api("/media/" + SITE + "/variant-cover/cover-600.png");
    expect(before.status).toBe(404);

    const published = await api("/v1/articles/" + article.id + "/publish", {
      method: "POST",
      headers: authHeaders(raw),
    });
    expect(published.status).toBe(200);

    const cover = await api("/media/" + SITE + "/variant-cover/cover.png");
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toContain("image/png");

    const small = await api("/media/" + SITE + "/variant-cover/cover-600.png");
    expect(small.status).toBe(200);
    expect(small.headers.get("content-type")).toContain("image/png");

    const secret = await api("/media/" + SITE + "/variant-cover/secret.png");
    expect(secret.status).toBe(404);
  });
});
