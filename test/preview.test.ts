import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signPreview } from "../src/preview";
import { api, authHeaders, insertToken, SITE } from "./helpers";

describe("preview signatures", () => {
  it("serves a noindex preview for a valid unexpired signature", async () => {
    const raw = "cms_dev_preview_token_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii";
    await insertToken({ raw, role: "editor" });
    await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "preview-me",
        lang: "en",
        title: "Preview me",
        body_md: "Secret draft",
      }),
    });
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sig = await signPreview(env.PREVIEW_HMAC_SECRET, SITE, "preview-me", "en", exp);
    const res = await api(`/preview/${SITE}/preview-me?lang=en&exp=${exp}&sig=${sig}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    const html = await res.text();
    expect(html).toContain("Preview me");
    expect(html).toContain('name="robots" content="noindex,nofollow"');
  });

  it("rejects expired signatures", async () => {
    const exp = Math.floor(Date.now() / 1000) - 10;
    const sig = await signPreview(env.PREVIEW_HMAC_SECRET, SITE, "preview-me", "en", exp);
    const res = await api(`/preview/${SITE}/preview-me?lang=en&exp=${exp}&sig=${sig}`);
    expect(res.status).toBe(403);
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
  });

  it("rejects tampered signatures", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sig = await signPreview(env.PREVIEW_HMAC_SECRET, SITE, "preview-me", "en", exp);
    const bad = sig.replace(/^[0-9a-f]/, (ch) => (ch === "a" ? "b" : "a"));
    const res = await api(`/preview/${SITE}/preview-me?lang=en&exp=${exp}&sig=${bad}`);
    expect(res.status).toBe(403);
  });
});
