import { env } from "cloudflare:workers";
import type { D1Migration } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { parseRetentionDays, runRetention } from "../src/retention";
import { api, authHeaders, insertToken, SITE } from "./helpers";

const NOW = new Date("2026-12-30T03:00:00.000Z");
const OLD = "2025-01-01T00:00:00.000Z";
const RECENT = "2026-12-20T00:00:00.000Z";

function testEnv(audit: unknown, revisions: unknown): Env {
  return {
    ...env,
    AUDIT_LOG_RETENTION_DAYS: audit,
    REVISION_RETENTION_DAYS: revisions,
  } as Env;
}

async function addAudit(id: string, created: string) {
  await env.DB.prepare("INSERT INTO audit_log (id, token_id, action, target, detail, created_at) VALUES (?, NULL, 'test', 'test', ?, ?)")
    .bind(id, "private audit detail", created)
    .run();
}

async function addArticle(id: string) {
  await env.DB.prepare(
    "INSERT INTO articles (id, site_id, slug, lang, translation_group, title, description, body_md, rendered_html, status, updated_at) VALUES (?, 'site_timeofmeeting', ?, 'en', ?, 'Title', '', 'Private article body', '<p>Private article body</p>', 'draft', ?)",
  )
    .bind(id, id, id, OLD)
    .run();
}

async function addRevision(id: string, version: number, status: string, created: string, article = "ret-article") {
  await env.DB.prepare("INSERT INTO revisions (id, article_id, version, snapshot_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, article, version, JSON.stringify({ status, body_md: "Private article body" }), created)
    .run();
}

async function ids(table: "audit_log" | "revisions"): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT id FROM " + table + " ORDER BY id").all<{ id: string }>();
  return results.map((r) => r.id);
}

let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM revisions"),
    env.DB.prepare("DELETE FROM articles"),
    env.DB.prepare("DELETE FROM audit_log"),
  ]);
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("retention settings", () => {
  it("uses the wrangler defaults", () => {
    expect(env.AUDIT_LOG_RETENTION_DAYS).toBe("365");
    expect(env.REVISION_RETENTION_DAYS).toBe("0");
    expect(parseRetentionDays(env.AUDIT_LOG_RETENTION_DAYS)).toEqual({ kind: "enabled", days: 365 });
    expect(parseRetentionDays(env.REVISION_RETENTION_DAYS)).toEqual({ kind: "disabled", reason: "zero" });
  });

  it("accepts non-negative integers as numbers or strings", () => {
    expect(parseRetentionDays(30)).toEqual({ kind: "enabled", days: 30 });
    expect(parseRetentionDays("30")).toEqual({ kind: "enabled", days: 30 });
    for (const value of [0, "0"]) {
      expect(parseRetentionDays(value)).toEqual({ kind: "disabled", reason: "zero" });
    }
    expect(parseRetentionDays(undefined)).toEqual({ kind: "disabled", reason: "unset" });
  });

  it.each([-1, 1.5, "abc", "", "-1", "1.5", " ", "1e2", null, true, false, Infinity, NaN])(
    "warns about invalid value %s and skips only that cleanup",
    async (value) => {
      await addAudit("old", OLD);
      await addArticle("ret-article");
      await addRevision("r1", 1, "draft", OLD);
      await addRevision("r2", 2, "draft", OLD);

      await runRetention(testEnv(value, "30"), NOW);
      expect(await ids("audit_log")).toEqual(["old"]);
      expect(await ids("revisions")).toEqual(["r2"]);

      await addRevision("r3", 1, "draft", OLD);
      await runRetention(testEnv("365", value), NOW);
      expect(await ids("audit_log")).toEqual([]);
      expect(await ids("revisions")).toEqual(["r2", "r3"]);

      const warnings = warn.mock.calls.map((call: unknown[]) => String(call[0]));
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain("AUDIT_LOG_RETENTION_DAYS must be an integer greater than or equal to 0");
      expect(warnings[1]).toContain("REVISION_RETENTION_DAYS must be an integer greater than or equal to 0");
    },
  );
});

describe("retention cleanup", () => {
  it("deletes audit rows older than the limit and keeps newer rows", async () => {
    const cutoff = NOW.getTime() - 365 * 86400000;
    await addAudit("a-old", new Date(cutoff - 1).toISOString());
    await addAudit("b-boundary", new Date(cutoff).toISOString());
    await addAudit("c-new", RECENT);
    await runRetention(testEnv("365", "0"), NOW);
    expect(await ids("audit_log")).toEqual(["b-boundary", "c-new"]);
    const lines = log.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])) as Record<string, unknown>);
    expect(lines).toContainEqual(expect.objectContaining({ event: "retention_cleanup", cleanup: "audit_log", deleted: 1 }));
    expect(lines).toContainEqual(expect.objectContaining({ event: "retention_cleanup", cleanup: "revisions", deleted: 0 }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("private audit detail");
  });

  it("keeps the current revision and every revision that was published", async () => {
    await addArticle("ret-article");
    await addRevision("r1", 1, "draft", OLD);
    await addRevision("r2", 2, "published", OLD);
    await addRevision("r3", 3, "approved", OLD);
    await addRevision("r4", 4, "draft", RECENT);
    await addRevision("r5", 5, "draft", OLD);
    await addArticle("ret-other");
    await addRevision("other-current", 1, "draft", OLD, "ret-other");

    await runRetention(testEnv("0", "30"), NOW);
    expect(await ids("revisions")).toEqual(["other-current", "r2", "r4", "r5"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("Private article body");
  });

  it("remembers published API revisions after the article is unpublished", async () => {
    const raw = "cms_dev_retention_" + "b".repeat(40);
    await insertToken({ raw, role: "publisher" });
    const headers = authHeaders(raw, { "content-type": "application/json" });
    const created = await api("/v1/articles", {
      method: "POST",
      headers,
      body: JSON.stringify({ site: SITE, slug: "ret-api", lang: "en", title: "Ret", body_md: "First" }),
    });
    const { id } = (await created.json()) as { id: string };
    expect((await api("/v1/articles/" + id + "/publish", { method: "POST", headers })).status).toBe(200);
    expect((await api("/v1/articles/" + id + "/unpublish", { method: "POST", headers })).status).toBe(200);
    expect(
      (await api("/v1/articles/" + id, { method: "PATCH", headers, body: JSON.stringify({ body_md: "Second" }) })).status,
    ).toBe(200);
    await env.DB.prepare("UPDATE revisions SET created_at = ? WHERE article_id = ?").bind(OLD, id).run();

    await runRetention(testEnv("0", "30"), NOW);
    const { results } = await env.DB.prepare("SELECT version, was_published FROM revisions WHERE article_id = ? ORDER BY version")
      .bind(id)
      .all();
    expect(results).toEqual([
      { version: 2, was_published: 1 },
      { version: 4, was_published: 0 },
    ]);
  });

  it("marks existing published and unknown revisions in the migration backfill", async () => {
    await addArticle("ret-article");
    const migrations = (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
    const migration = migrations.find((m) => m.name === "0002_revision_published_marker.sql");
    expect(migration).toBeDefined();
    const backfill = migration!.queries.find((q) => q.trim().startsWith("UPDATE revisions SET was_published"));
    expect(backfill).toBeDefined();
    await addRevision("draft", 1, "draft", OLD);
    await addRevision("published", 2, "published", OLD);
    await addRevision("approved", 3, "approved", OLD);
    await env.DB.prepare("INSERT INTO revisions (id, article_id, version, snapshot_json, created_at) VALUES ('unknown', 'ret-article', 4, '{}', ?)")
      .bind(OLD)
      .run();
    const initial = await env.DB.prepare("SELECT id, was_published FROM revisions ORDER BY version").all();
    expect(initial.results).toEqual([
      { id: "draft", was_published: 0 },
      { id: "published", was_published: 1 },
      { id: "approved", was_published: 0 },
      { id: "unknown", was_published: 1 },
    ]);
    await env.DB.prepare("UPDATE revisions SET was_published = 0").run();
    await env.DB.prepare(backfill!).run();
    const after = await env.DB.prepare("SELECT id, was_published FROM revisions ORDER BY version").all();
    expect(after.results).toEqual(initial.results);
  });

  it.each([0, "0", undefined])("does not delete anything when both settings are %s", async (value) => {
    await addAudit("old", OLD);
    await addArticle("ret-article");
    await addRevision("r1", 1, "draft", OLD);
    await addRevision("r2", 2, "draft", OLD);
    await runRetention(testEnv(value, value), NOW);
    expect(await ids("audit_log")).toEqual(["old"]);
    expect(await ids("revisions")).toEqual(["r1", "r2"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("deletes a backlog in bounded batches", async () => {
    const total = 5300;
    await env.DB.prepare(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO audit_log (id, action, target, created_at) SELECT 'bulk-' || i, 'test', 'test', ? FROM n",
    )
      .bind(total, OLD)
      .run();
    await addAudit("new", RECENT);
    await runRetention(testEnv("365", "0"), NOW);
    let remaining = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log").first<{ n: number }>();
    expect(remaining?.n).toBe(301);
    await runRetention(testEnv("365", "0"), NOW);
    remaining = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log").first<{ n: number }>();
    expect(remaining?.n).toBe(1);
  });

  it("continues with the other cleanup if one cleanup fails", async () => {
    await addAudit("old", OLD);
    await addArticle("ret-article");
    await addRevision("r1", 1, "draft", OLD);
    await addRevision("r2", 2, "draft", OLD);
    const db = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (sql.startsWith("DELETE FROM audit_log")) throw new Error("database failure");
            return target.prepare(sql);
          };
        }
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await runRetention({ ...testEnv("365", "30"), DB: db }, NOW);
    expect(await ids("audit_log")).toEqual(["old"]);
    expect(await ids("revisions")).toEqual(["r2"]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("runs retention from the scheduled handler", async () => {
    await addAudit("old", OLD);
    await addAudit("new", new Date().toISOString());
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(p: Promise<unknown>) {
        pending.push(p);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;
    const handler = worker.scheduled!;
    await handler.call(worker, {} as ScheduledController, testEnv("365", "0"), ctx);
    await Promise.all(pending);
    expect(await ids("audit_log")).toEqual(["new"]);
  });
});
