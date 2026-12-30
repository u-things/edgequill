import { nowIso } from "./ids";

export type BackupResult = {
  scanned: number;
  copied: number;
  skipped: number;
};

/**
 * Nightly copy of new or changed media objects into the backup bucket.
 * Destination keys are `snapshots/<yyyy-mm-dd>/<original-key>` so a bucket-lock
 * rule can retain snapshots without blocking later overwrites of the live object.
 */
export async function backupMedia(env: Env): Promise<BackupResult> {
  const day = new Date().toISOString().slice(0, 10);
  let cursor: string | undefined;
  let scanned = 0;
  let copied = 0;
  let skipped = 0;

  do {
    const listed = await env.MEDIA.list({ cursor, limit: 500 });
    for (const object of listed.objects) {
      scanned += 1;
      const previous = await env.DB.prepare("SELECT etag FROM backup_objects WHERE r2_key = ?")
        .bind(object.key)
        .first<{ etag: string }>();
      if (previous?.etag === object.etag) {
        skipped += 1;
        continue;
      }
      const body = await env.MEDIA.get(object.key);
      if (!body) {
        skipped += 1;
        continue;
      }
      const destKey = `snapshots/${day}/${object.key}`;
      await env.MEDIA_BACKUP.put(destKey, body.body, {
        httpMetadata: body.httpMetadata,
        customMetadata: {
          source_etag: object.etag,
          backed_up_at: nowIso(),
        },
      });
      await env.DB.prepare(
        `INSERT INTO backup_objects (r2_key, etag, copied_at) VALUES (?, ?, ?)
         ON CONFLICT(r2_key) DO UPDATE SET etag = excluded.etag, copied_at = excluded.copied_at`,
      )
        .bind(object.key, object.etag, nowIso())
        .run();
      copied += 1;
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  console.log(JSON.stringify({ event: "media_backup", scanned, copied, skipped, day }));
  return { scanned, copied, skipped };
}
