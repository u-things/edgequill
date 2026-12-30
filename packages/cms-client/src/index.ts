/**
 * Reference client for a site Worker.
 * Reads go through a Cloudflare service binding (Fetcher). Responses are cached
 * at the edge. If the CMS is unreachable or errors, the last good copy is served.
 */

export type CmsArticleListItem = {
  id: string;
  site: string;
  slug: string;
  lang: string;
  translation_group: string;
  title: string;
  description: string;
  cover_key: string | null;
  published_at: string | null;
  updated_at: string;
  canonical: string | null;
  cache_epoch: number;
};

export type CmsArticle = CmsArticleListItem & {
  rendered_html: string;
  status: string;
};

export type CmsClientOptions = {
  /** Service binding to the CMS Worker. */
  cms: Fetcher;
  site: string;
  cache?: Cache;
  /** Freshness window before a background-quality refresh. Default 30s. */
  ttlSeconds?: number;
  /** How long a cached copy may be served after CMS failure. Default 7 days. */
  staleIfErrorSeconds?: number;
};

type CacheEnvelope<T> = {
  stored_at: number;
  cache_epoch: number;
  body: T;
};

const DEFAULT_TTL = 30;
const DEFAULT_STALE = 7 * 24 * 60 * 60;

export function createCmsClient(options: CmsClientOptions) {
  const ttl = options.ttlSeconds ?? DEFAULT_TTL;
  const staleIfError = options.staleIfErrorSeconds ?? DEFAULT_STALE;
  const cache = options.cache;

  async function getJson<T extends { cache_epoch?: number }>(path: string): Promise<T> {
    const cacheKey = new Request(`https://cms-cache.internal${path}`);
    const cached = cache ? await readCache<T>(cache, cacheKey) : null;
    const now = Date.now();

    if (cached && now - cached.stored_at < ttl * 1000) {
      return cached.body;
    }

    try {
      const epoch = await fetchEpoch(options.cms, options.site);
      if (cached && epoch !== null && epoch === cached.cache_epoch && now - cached.stored_at < staleIfError * 1000) {
        // Epoch unchanged: keep serving cache, but refresh stored_at on success path below when we do fetch.
      }
      const response = await options.cms.fetch(`https://cms.internal${path}`);
      if (!response.ok) {
        if (cached && now - cached.stored_at < staleIfError * 1000) {
          return cached.body;
        }
        throw new Error(`CMS read failed: ${response.status}`);
      }
      const body = (await response.json()) as T;
      if (cache) {
        await writeCache(cache, cacheKey, {
          stored_at: now,
          cache_epoch: body.cache_epoch ?? epoch ?? 0,
          body,
        });
      }
      return body;
    } catch (error) {
      if (cached && now - cached.stored_at < staleIfError * 1000) {
        return cached.body;
      }
      throw error;
    }
  }

  return {
    listPublished(lang: string, limit = 50, offset = 0) {
      const qs = new URLSearchParams({ lang, limit: String(limit), offset: String(offset) });
      return getJson<{ site: string; lang: string; cache_epoch: number; articles: CmsArticleListItem[] }>(
        `/internal/sites/${options.site}/articles?${qs}`,
      );
    },
    getPublished(slug: string, lang: string) {
      const qs = new URLSearchParams({ lang });
      return getJson<CmsArticle>(`/internal/sites/${options.site}/articles/${slug}?${qs}`);
    },
    getTranslations(slug: string, lang: string) {
      const qs = new URLSearchParams({ lang });
      return getJson<{
        translation_group: string;
        cache_epoch: number;
        translations: Array<{ site: string; slug: string; lang: string; title: string }>;
      }>(`/internal/sites/${options.site}/articles/${slug}/translations?${qs}`);
    },
    async getMedia(key: string): Promise<Response> {
      const path = `/internal/media/${key}`;
      const cacheKey = new Request(`https://cms-cache.internal${path}`);
      const cached = cache ? await cache.match(cacheKey) : undefined;
      try {
        const response = await options.cms.fetch(`https://cms.internal${path}`);
        if (!response.ok) {
          if (cached) {
            return cached;
          }
          return response;
        }
        if (cache) {
          await cache.put(cacheKey, response.clone());
        }
        return response;
      } catch (error) {
        if (cached) {
          return cached;
        }
        throw error;
      }
    },
    /** Drop cached copies after a publish webhook or manual refresh. */
    async purge(paths: string[]) {
      if (!cache) {
        return;
      }
      await Promise.all(paths.map((path) => cache.delete(new Request(`https://cms-cache.internal${path}`))));
    },
  };
}

async function fetchEpoch(cms: Fetcher, site: string): Promise<number | null> {
  try {
    const response = await cms.fetch(`https://cms.internal/internal/sites/${site}/meta`);
    if (!response.ok) {
      return null;
    }
    const meta = (await response.json()) as { cache_epoch?: number };
    return meta.cache_epoch ?? null;
  } catch {
    return null;
  }
}

async function readCache<T>(cache: Cache, key: Request): Promise<CacheEnvelope<T> | null> {
  const hit = await cache.match(key);
  if (!hit) {
    return null;
  }
  try {
    return (await hit.json()) as CacheEnvelope<T>;
  } catch {
    return null;
  }
}

async function writeCache<T>(cache: Cache, key: Request, envelope: CacheEnvelope<T>): Promise<void> {
  await cache.put(
    key,
    new Response(JSON.stringify(envelope), {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=604800",
      },
    }),
  );
}
