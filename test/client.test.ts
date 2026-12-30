import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createCmsClient } from "../packages/cms-client/src/index";
import { api, authHeaders, insertToken, SITE } from "./helpers";

describe("site client stale-if-error", () => {
  it("returns the last good cached article when the CMS later fails", async () => {
    const raw = "cms_dev_client_token_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk";
    await insertToken({ raw, role: "publisher" });
    const created = await api("/v1/articles", {
      method: "POST",
      headers: authHeaders(raw, { "content-type": "application/json" }),
      body: JSON.stringify({
        site: SITE,
        slug: "cached-article",
        lang: "en",
        title: "Cached",
        body_md: "Keep me",
      }),
    });
    const article = (await created.json()) as { id: string };
    await api(`/v1/articles/${article.id}/publish`, { method: "POST", headers: authHeaders(raw) });

    const cache = await caches.open("cms-client-test");
    let fail = false;
    const cms = {
      fetch: async (input: RequestInfo | URL) => {
        if (fail) {
          throw new Error("cms down");
        }
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        return exports.default.fetch(url);
      },
    } as Fetcher;

    const client = createCmsClient({ cms, site: SITE, cache, ttlSeconds: 0, staleIfErrorSeconds: 3600 });
    const first = await client.getPublished("cached-article", "en");
    expect(first.title).toBe("Cached");

    fail = true;
    const stale = await client.getPublished("cached-article", "en");
    expect(stale.title).toBe("Cached");
    expect(stale.rendered_html).toContain("Keep me");
  });
});
