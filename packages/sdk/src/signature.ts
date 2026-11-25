import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_SIGNATURES = ["github", "gitlab", "generic", "none"] as const;
export type WebhookSignature = (typeof WEBHOOK_SIGNATURES)[number];

export interface SignatureCheck {
  scheme: WebhookSignature;
  secret: string | undefined;
  raw: string;
  headers: Record<string, string>;
  header?: string;
  prefix?: string;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hmacSha256(secret: string, raw: string): string {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

function matches(check: SignatureCheck, secret: string): boolean {
  const { headers } = check;
  switch (check.scheme) {
    case "none":
      return true;
    case "github": {
      const given = headers["x-hub-signature-256"];
      return given !== undefined && safeEqual(given, `sha256=${hmacSha256(secret, check.raw)}`);
    }
    case "gitlab": {
      const given = headers[(check.header ?? "x-gitlab-token").toLowerCase()];
      return given !== undefined && safeEqual(given, secret);
    }
    case "generic": {
      const given = headers[(check.header ?? "x-signature").toLowerCase()];
      return given !== undefined && safeEqual(given, `${check.prefix ?? ""}${hmacSha256(secret, check.raw)}`);
    }
  }
}

export function verifySignature(check: SignatureCheck): boolean {
  if (check.scheme === "none") return true;
  const { secret } = check;
  if (secret === undefined || secret === "") return false;
  return matches(check, secret);
}
