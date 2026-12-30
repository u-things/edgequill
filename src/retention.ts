const BATCH_SIZE = 500;
const MAX_BATCHES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

type RetentionEnv = {
  DB: D1Database;
  AUDIT_LOG_RETENTION_DAYS?: unknown;
  REVISION_RETENTION_DAYS?: unknown;
};

export type RetentionSetting =
  | { kind: "disabled"; reason: "unset" | "zero" | "invalid" }
  | { kind: "enabled"; days: number };

export function parseRetentionDays(value: unknown): RetentionSetting {
  if (value === undefined) {
    return { kind: "disabled", reason: "unset" };
  }
  let days: number | null = null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    days = value;
  } else if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    days = Number(value);
  }
  if (days === null) {
    return { kind: "disabled", reason: "invalid" };
  }
  if (days === 0) {
    return { kind: "disabled", reason: "zero" };
  }
  return { kind: "enabled", days };
}

const CLEANUPS = [
  {
    name: "audit_log",
    variable: "AUDIT_LOG_RETENTION_DAYS",
    sql: "DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE created_at < ? ORDER BY created_at LIMIT ?) RETURNING id",
  },
  {
    name: "revisions",
    variable: "REVISION_RETENTION_DAYS",
    sql:
      "DELETE FROM revisions WHERE was_published = 0 AND id IN (" +
      "SELECT r.id FROM revisions r WHERE r.created_at < ? AND r.was_published = 0 " +
      "AND EXISTS (SELECT 1 FROM revisions newer WHERE newer.article_id = r.article_id AND newer.version > r.version) " +
      "AND CASE WHEN json_valid(r.snapshot_json) THEN COALESCE(json_extract(r.snapshot_json, '$.status'), '') IN ('draft', 'approved') ELSE 0 END " +
      "ORDER BY r.created_at LIMIT ?) RETURNING id",
  },
] as const;

export async function runRetention(env: RetentionEnv, now: Date = new Date()): Promise<void> {
  for (const cleanup of CLEANUPS) {
    const setting = parseRetentionDays(env[cleanup.variable]);
    if (setting.kind === "disabled") {
      if (setting.reason === "invalid") {
        console.warn(
          JSON.stringify({
            event: "retention_invalid_config",
            cleanup: cleanup.name,
            variable: cleanup.variable,
            message: cleanup.variable + " must be an integer greater than or equal to 0. Skipping this cleanup.",
          }),
        );
      }
      console.log(
        JSON.stringify({ event: "retention_cleanup", cleanup: cleanup.name, status: "skipped", reason: setting.reason, deleted: 0 }),
      );
      continue;
    }

    let deleted = 0;
    let more = false;
    try {
      const cutoffMs = now.getTime() - setting.days * DAY_MS;
      const cutoffDate = new Date(cutoffMs);
      if (!Number.isNaN(cutoffDate.getTime()) && cutoffDate.getUTCFullYear() >= 0 && cutoffDate.getUTCFullYear() <= 9999) {
        const cutoff = cutoffDate.toISOString();
        for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
          const result = await env.DB.prepare(cleanup.sql).bind(cutoff, BATCH_SIZE).all();
          const count = result.results.length;
          deleted += count;
          more = count === BATCH_SIZE;
          if (!more) {
            break;
          }
        }
      }
      console.log(
        JSON.stringify({
          event: "retention_cleanup",
          cleanup: cleanup.name,
          status: "completed",
          retention_days: setting.days,
          deleted,
          batch_limit_reached: more,
        }),
      );
    } catch {
      console.error(
        JSON.stringify({
          event: "retention_cleanup",
          cleanup: cleanup.name,
          status: "failed",
          retention_days: setting.days,
          deleted,
          message: "Cleanup failed. The remaining cleanup will continue.",
        }),
      );
    }
  }
}
