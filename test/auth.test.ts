import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, authHeaders, insertToken, SITE } from "./helpers";

describe("auth scoping and revocation", () => {
  it("rejects missing tokens on writes", async () => {
    const res = await api("/v1/articles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it("lets a site-scoped editor draft on that site only", async () => {
    const raw = "cms_dev_editor_site_scoped_token_aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await insertToken({ raw, role: "editor", siteId: "site_timeofmeeting" });

    const ok = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "scoped-ok",
        lang: "en",
        title: "Scoped",
        body_md: "Hello",
      }),
    });
    expect(ok.status).toBe(201);

    const denied = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: "carloanmath.com",
        slug: "scoped-no",
        lang: "en",
        title: "Nope",
        body_md: "Hello",
      }),
    });
    expect(denied.status).toBe(403);
  });

  it("blocks editors from publishing", async () => {
    const raw = "cms_dev_editor_cannot_publish_bbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    await insertToken({ raw, role: "editor" });
    const created = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "editor-draft",
        lang: "en",
        title: "Draft",
        body_md: "Body",
      }),
    });
    const article = (await created.json()) as { id: string };
    const pub = await api(`/v1/articles/${article.id}/publish`, {
      method: "POST",
      headers: authHeaders(raw),
    });
    expect(pub.status).toBe(403);
  });

  it("rejects revoked tokens", async () => {
    const raw = "cms_dev_revoked_token_cccccccccccccccccccccccccccccccccccc";
    await insertToken({ raw, role: "publisher", revoked: true });
    const res = await api("/v1/articles?site=timeofmeeting.com", {
      headers: authHeaders(raw),
    });
    expect(res.status).toBe(401);
  });

  it("records writes in the audit log", async () => {
    const raw = "cms_dev_audit_token_dddddddddddddddddddddddddddddddddddddd";
    const tokenId = await insertToken({ raw, role: "publisher" });
    await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "audited",
        lang: "en",
        title: "Audited",
        body_md: "Body",
      }),
    });
    const row = await env.DB.prepare("SELECT action, token_id FROM audit_log WHERE token_id = ?")
      .bind(tokenId)
      .first<{ action: string; token_id: string }>();
    expect(row?.action).toBe("article.create");
  });
});
