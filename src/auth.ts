import { hexToBytes, sha256Hex, timingSafeEqual } from "./crypto";
import type { TokenRow } from "./db";
import type { Role } from "./schemas";

export type AuthContext = {
  token: TokenRow;
};

const DUMMY_HASH = "0".repeat(64);

export function parseBearer(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export function tokenEnvironment(token: string): "dev" | "prod" | null {
  if (token.startsWith("cms_dev_")) {
    return "dev";
  }
  if (token.startsWith("cms_prod_")) {
    return "prod";
  }
  return null;
}

export async function authenticate(
  db: D1Database,
  envName: string,
  bearer: string | null,
): Promise<TokenRow | null> {
  if (!bearer) {
    return null;
  }
  const tokenEnv = tokenEnvironment(bearer);
  const computed = await sha256Hex(bearer);
  const row = await db.prepare("SELECT * FROM api_tokens WHERE token_hash = ?").bind(computed).first<TokenRow>();
  const stored = row?.token_hash ?? DUMMY_HASH;
  const matches = timingSafeEqual(hexToBytes(computed), hexToBytes(stored));
  if (!row || !matches) {
    return null;
  }
  if (row.revoked_at) {
    return null;
  }
  if (row.environment !== envName || tokenEnv !== envName) {
    return null;
  }
  return row;
}

export function canWriteSite(token: TokenRow, siteId: string): boolean {
  return token.site_id === null || token.site_id === siteId;
}

export function hasRole(token: TokenRow, needed: Role): boolean {
  if (needed === "editor") {
    return token.role === "editor" || token.role === "publisher";
  }
  return token.role === "publisher";
}

export async function touchToken(db: D1Database, tokenId: string, at: string): Promise<void> {
  await db.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(at, tokenId).run();
}
