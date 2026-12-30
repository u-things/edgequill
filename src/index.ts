import { WorkerEntrypoint } from "cloudflare:workers";
import { app } from "./app";
import { backupMedia } from "./backup";
import { runRetention } from "./retention";
import { getMediaRecord, getPublished, getSiteMeta, getTranslations, listPublished } from "./reads";

export class CmsReads extends WorkerEntrypoint<Env> {
  listPublished(site: string, lang: string, limit = 50, offset = 0) {
    return listPublished(this.env, site, lang, limit, offset);
  }

  getPublished(site: string, slug: string, lang: string) {
    return getPublished(this.env, site, slug, lang);
  }

  getTranslations(site: string, slug: string, lang: string) {
    return getTranslations(this.env, site, slug, lang);
  }

  getMedia(key: string) {
    return getMediaRecord(this.env, key);
  }

  getSiteMeta(site: string) {
    return getSiteMeta(this.env, site);
  }
}

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await runRetention(env);
        await backupMedia(env);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
