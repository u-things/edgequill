import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, authHeaders, insertToken, internalApi, SITE } from "./helpers";

describe("publish flow", () => {
  it("hides drafts from public reads and exposes them after publish", async () => {
    const raw = "cms_dev_publisher_flow_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    await insertToken({ raw, role: "publisher" });

    const created = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "publish-me",
        lang: "en",
        title: "Publish me",
        description: "Soon",
        body_md: "Hello **world**",
      }),
    });
    expect(created.status).toBe(201);
    const article = (await created.json()) as { id: string };

    const hidden = await internalApi(`/internal/sites/${SITE}/articles/publish-me?lang=en`);
    expect(hidden.status).toBe(404);

    const published = await api(`/v1/articles/${article.id}/publish`, {
      method: "POST",
      headers: authHeaders(raw),
    });
    expect(published.status).toBe(200);
    const payload = (await published.json()) as { cache: { purge: boolean; cache_epoch: number } };
    expect(payload.cache.purge).toBe(true);

    const visible = await internalApi(`/internal/sites/${SITE}/articles/publish-me?lang=en`);
    expect(visible.status).toBe(200);
    const body = (await visible.json()) as { rendered_html: string; title: string };
    expect(body.title).toBe("Publish me");
    expect(body.rendered_html).toContain("<strong>world</strong>");

    const list = await internalApi(`/internal/sites/${SITE}/articles?lang=en`);
    const listBody = (await list.json()) as { articles: Array<{ slug: string }> };
    expect(listBody.articles.some((a) => a.slug === "publish-me")).toBe(true);

    const revisions = await env.DB.prepare("SELECT COUNT(*) AS n FROM revisions WHERE article_id = ?")
      .bind(article.id)
      .first<{ n: number }>();
    expect((revisions?.n ?? 0) >= 2).toBe(true);

    const unpublished = await api(`/v1/articles/${article.id}/unpublish`, {
      method: "POST",
      headers: authHeaders(raw),
    });
    expect(unpublished.status).toBe(200);
    const gone = await internalApi(`/internal/sites/${SITE}/articles/publish-me?lang=en`);
    expect(gone.status).toBe(404);
  });
});
