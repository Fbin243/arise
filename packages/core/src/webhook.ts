import { createHmac, timingSafeEqual } from "node:crypto";

export function hmacHeader(secret: string, raw: string, prefix: string): string {
  return `${prefix}${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export function verifyHmac(secret: string | undefined, raw: string, given: string | undefined, prefix: string): boolean {
  if (secret === undefined || secret === "" || given === undefined) return false;
  const want = Buffer.from(hmacHeader(secret, raw, prefix));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}
