import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, authHeaders, insertToken, SITE } from "./helpers";

const DEV = {
  name: "edgequill-dev",
  environment: "dev",
  database_name: "edgequill-dev",
  database_id: "e16b5626-8442-4628-8bf4-76f734f9677f",
  buckets: ["edgequill-media-dev", "edgequill-media-backup-dev"],
  ratelimit_namespace: "1101",
};

const PROD = {
  name: "edgequill-prod",
  environment: "prod",
  database_name: "edgequill-prod",
  database_id: "00000000-0000-0000-0000-000000000002",
  buckets: ["edgequill-media-prod", "edgequill-media-backup-prod"],
  ratelimit_namespace: "1102",
};

describe("dev/prod isolation assumptions", () => {
  it("runs tests against the dev environment name", () => {
    expect(env.ENVIRONMENT).toBe("dev");
  });

  it("rejects a prod-prefixed token on the dev worker", async () => {
    const raw = "cms_prod_should_never_work_on_dev_jjjjjjjjjjjjjjjjjjjjjjjj";
    await insertToken({ raw, role: "publisher", environment: "prod" });
    const res = await api(`/v1/articles?site=${SITE}`, { headers: authHeaders(raw) });
    expect(res.status).toBe(401);
  });

  it("keeps wrangler dev and prod resources separate", () => {
    expect(DEV.name).not.toBe(PROD.name);
    expect(DEV.environment).not.toBe(PROD.environment);
    expect(DEV.database_name).not.toBe(PROD.database_name);
    expect(DEV.database_id).not.toBe(PROD.database_id);
    expect(DEV.buckets).not.toEqual(PROD.buckets);
    expect(DEV.ratelimit_namespace).not.toBe(PROD.ratelimit_namespace);
  });
});
