import { newId, nowIso } from "./ids";

export async function writeAudit(
  db: D1Database,
  entry: { tokenId: string | null; action: string; target: string; detail?: unknown },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO audit_log (id, token_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      newId("aud"),
      entry.tokenId,
      entry.action,
      entry.target,
      entry.detail === undefined ? null : JSON.stringify(entry.detail),
      nowIso(),
    )
    .run();
}
