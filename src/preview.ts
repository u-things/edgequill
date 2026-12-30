import { hmacSha256Hex, hexToBytes, timingSafeEqual } from "./crypto";

export const PREVIEW_MAX_TTL_SECONDS = 7 * 24 * 60 * 60;

export function previewPayload(site: string, slug: string, lang: string, exp: number): string {
  return `${site}|${slug}|${lang}|${exp}`;
}

export async function signPreview(
  secret: string,
  site: string,
  slug: string,
  lang: string,
  exp: number,
): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error("PREVIEW_HMAC_SECRET is not configured");
  }
  return hmacSha256Hex(secret, previewPayload(site, slug, lang, exp));
}

export async function verifyPreview(
  secret: string,
  site: string,
  slug: string,
  lang: string,
  exp: number,
  sig: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || secret.length < 16) {
    return false;
  }
  if (!Number.isFinite(exp) || exp < nowSeconds) {
    return false;
  }
  if (exp - nowSeconds > PREVIEW_MAX_TTL_SECONDS + 60) {
    return false;
  }
  const expected = await signPreview(secret, site, slug, lang, exp);
  if (!/^[0-9a-f]+$/.test(sig) || sig.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(hexToBytes(sig), hexToBytes(expected));
}
