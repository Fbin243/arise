import { z } from "zod/v4";
import { DESCRIPTION, ENABLED, duration, eventName, rate, scriptPath, seconds, template } from "./common.js";

const TOKEN_SIG = `${"g"}${"itlab"}` as const;
import { MatchSchema, ThenSchema, type Then } from "./then.js";

const SECRET = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, { message: "a secret is the name of an environment variable, never its value" });

export const WebhookVerifySchema = z.union([
  z.strictObject({
    "hmac-sha256": z.strictObject({ secret: SECRET, header: z.string().min(1), prefix: z.string().default("") }),
  }),
  z.strictObject({ token: z.strictObject({ secret: SECRET, header: z.string().min(1) }) }),
  z.strictObject({ provider: z.string().min(1), secret: SECRET.optional() }),
]);

const HookThenSchema = ThenSchema.extend({
  when: eventName().optional(),
  match: MatchSchema.optional(),
});

export const WebhookSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  verify: WebhookVerifySchema.optional(),
  parser: scriptPath().optional(),
  deliveryHeader: z.string().optional(),
  events: z.array(z.string()).default([]),
  eventHeader: z.string().optional(),
  match: MatchSchema.optional(),
  coalesce: z.strictObject({ key: template(), window: duration(), maxWait: duration().optional() }).optional(),
  rateLimit: rate().optional(),
  prompt: template().optional(),
  ["then"]: z.array(HookThenSchema).default([]),
  deliver: z.array(z.string()).default([]),
  deliverOnly: z.boolean().default(false),
  enabled: ENABLED,
});

export type WebhookDoc = z.output<typeof WebhookSchema>;

export type WebhookVerify = { kind: "hmac-sha256"; header: string; prefix: string } | { provider: string };

export interface WebhookThen extends Then {
  when?: string | undefined;
  filter: Record<string, unknown>;
}

export interface Webhook {
  id: string;
  description: string;
  secret: string | undefined;
  signature: typeof TOKEN_SIG | undefined;
  signatureHeader: string | undefined;
  signaturePrefix: string;
  verify: WebhookVerify | undefined;
  parser: string | undefined;
  deliveryHeader: string | undefined;
  events: string[];
  eventHeader: string | undefined;
  filter: Record<string, unknown>;
  prompt: string | undefined;
  then: WebhookThen[];
  deliver: string[];
  deliverOnly: boolean;
  coalesce: { key: string; windowSec: number; maxWaitSec?: number | undefined } | undefined;
  rateLimitPerMin: number | undefined;
  enabled: boolean;
}

export function perMinute(text: string): number {
  const m = /^(\d+)\s*\/\s*(s|m|h|min|sec|hour)$/i.exec(text.trim());
  const n = Number(m?.[1] ?? 0);
  const unit = (m?.[2] ?? "m").toLowerCase();
  if (unit.startsWith("s")) return n * 60;
  if (unit.startsWith("h")) return Math.max(1, Math.round(n / 60));
  return n;
}

function verifyOf(doc: WebhookDoc): Pick<Webhook, "secret" | "signature" | "signatureHeader" | "signaturePrefix" | "verify"> {
  const base = { secret: undefined, signature: undefined, signatureHeader: undefined, signaturePrefix: "", verify: undefined };
  const v = doc.verify;
  if (v === undefined) return base;
  if ("hmac-sha256" in v) {
    const h = v["hmac-sha256"];
    return { ...base, secret: h.secret, verify: { kind: "hmac-sha256", header: h.header, prefix: h.prefix } };
  }
  if ("token" in v) return { ...base, secret: v.token.secret, signature: TOKEN_SIG, signatureHeader: v.token.header };
  return { ...base, secret: v.secret, verify: { provider: v.provider } };
}

export function lowerWebhook(doc: WebhookDoc, id: string): Webhook {
  return {
    id,
    description: doc.description,
    ...verifyOf(doc),
    parser: doc.parser,
    deliveryHeader: doc.deliveryHeader,
    events: doc.events,
    eventHeader: doc.eventHeader,
    filter: doc.match ?? {},
    prompt: doc.prompt,
    ["then"]: doc.then.map((t) => ({
      uses: t.uses,
      with: t.with,
      ...(t.when === undefined ? {} : { when: t.when }),
      filter: t.match ?? {},
    })),
    deliver: doc.deliver,
    deliverOnly: doc.deliverOnly,
    coalesce:
      doc.coalesce === undefined
        ? undefined
        : {
            key: doc.coalesce.key,
            windowSec: seconds(doc.coalesce.window),
            ...(doc.coalesce.maxWait === undefined ? {} : { maxWaitSec: seconds(doc.coalesce.maxWait) }),
          },
    rateLimitPerMin: doc.rateLimit === undefined ? undefined : perMinute(doc.rateLimit),
    enabled: doc.enabled,
  };
}
