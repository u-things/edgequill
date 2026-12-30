import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/markdown";
import { sanitizeHtml } from "../src/sanitize";
import { api, authHeaders, insertToken, internalApi, PNG_1X1, SITE } from "./helpers";

describe("security hardening", () => {
  it("blocks /internal/* over public hostnames or with cf-connecting-ip", async () => {
    const pub = await api(`/internal/sites/${SITE}/meta`);
    expect(pub.status).toBe(404);

    const spoofed = await internalApi(`/internal/sites/${SITE}/meta`, {
      headers: { "cf-connecting-ip": "203.0.113.10" },
    });
    expect(spoofed.status).toBe(404);

    const ok = await internalApi(`/internal/sites/${SITE}/meta`);
    expect(ok.status).toBe(200);
  });

  it("blocks editors from creating articles directly in approved status", async () => {
    const raw = "cms_dev_editor_no_approve_create_11111111111111111111111111";
    await insertToken({ raw, role: "editor" });

    const res = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "editor-approved-attempt",
        lang: "en",
        title: "Nope",
        body_md: "Hello",
        status: "approved",
      }),
    });
    expect(res.status).toBe(403);
  });

  it("scopes /preview-media/* to the signed site and slug", async () => {
    const raw = "cms_dev_preview_scope_token_222222222222222222222222222222";
    await insertToken({ raw, role: "publisher" });

    await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "preview-a",
        lang: "en",
        title: "A",
        body_md: "Body A",
      }),
    });

    const form = new FormData();
    form.set("site", SITE);
    form.set("slug", "secret-b");
    form.set("filename", "secret.png");
    form.set("file", new File([PNG_1X1], "secret.png", { type: "image/png" }));
    const uploaded = await api("/v1/media", { method: "POST", headers: authHeaders(raw), body: form });
    expect(uploaded.status).toBe(200);

    const previewRes = await api("/v1/preview-links", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({ site: SITE, slug: "preview-a", lang: "en" }),
    });
    const { url } = (await previewRes.json()) as { url: string };
    const qs = new URL(url).searchParams;

    const crossSlug = await api(
      `/preview-media/${SITE}/secret-b/secret.png?site=${SITE}&slug=preview-a&lang=en&exp=${qs.get("exp")}&sig=${qs.get("sig")}`,
    );
    expect(crossSlug.status).toBe(403);
  });

  it("strips SVG, protocol-relative URLs, and control-char javascript URLs without double-escaping entities", () => {
    const svg = sanitizeHtml('<svg onload="alert(1)"><script>alert(2)</script><path d="M0 0"/></svg><p>Safe</p>');
    expect(svg).toBe("<p>Safe</p>");

    const protoRel = sanitizeHtml('<a href="//evil.com/phish">link</a>');
    expect(protoRel).not.toContain("evil.com");
    expect(protoRel).not.toContain("<a ");

    const ctrlJs = sanitizeHtml('<a href="\u0001javascript:alert(1)">bad</a>');
    expect(ctrlJs).not.toContain("javascript:");
    expect(ctrlJs).not.toContain("<a ");

    const md = renderMarkdown("Tom & Jerry's calendar");
    expect(md).toContain("Tom &amp; Jerry");
    expect(md).not.toContain("&amp;amp;");
  });

  it("returns 400 invalid_json on malformed JSON bodies", async () => {
    const raw = "cms_dev_malformed_json_token_33333333333333333333333333333";
    await insertToken({ raw, role: "editor" });
    const res = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: "{not-json",
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("invalid_json");
  });
});
