import { env, exports } from "cloudflare:workers";
import { sha256Hex } from "../src/crypto";

export const SITE = "timeofmeeting.com";

export async function insertToken(opts: {
  raw: string;
  role: "editor" | "publisher";
  siteId?: string | null;
  environment?: "dev" | "prod";
  revoked?: boolean;
}): Promise<string> {
  const id = `tok_${crypto.randomUUID().slice(0, 8)}`;
  const hash = await sha256Hex(opts.raw);
  await env.DB.prepare(
    `INSERT INTO api_tokens (id, name, token_hash, token_hint, site_id, role, environment, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      "test",
      hash,
      opts.raw.slice(0, 16),
      opts.siteId === undefined ? "site_timeofmeeting" : opts.siteId,
      opts.role,
      opts.environment ?? "dev",
      new Date().toISOString(),
      opts.revoked ? new Date().toISOString() : null,
    )
    .run();
  return id;
}

export function api(path: string, init: RequestInit = {}) {
  return exports.default.fetch(`https://cms.test${path}`, init);
}

export function internalApi(path: string, init: RequestInit = {}) {
  return exports.default.fetch(`https://cms.internal${path}`, init);
}

export function authHeaders(token: string, extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${token}`, ...extra };
}

export const PNG_1X1 = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
