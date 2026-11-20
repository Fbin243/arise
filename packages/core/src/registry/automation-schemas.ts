import { WEBHOOK_SIGNATURES } from "@arise/sdk/protocol";
import { z } from "zod";
import { ScriptFieldsSchema, ScriptRefSchema } from "./script-fields.js";

const FilterSchema = z.record(z.unknown()).default({});

const ThenCallSchema = z.object({
  uses: z.string().min(1),
  with: z.record(z.unknown()).default({}),
});

export const CronThenSchema = ThenCallSchema;

export const WebhookThenSchema = ThenCallSchema.extend({ filter: FilterSchema });

export const JobParamSchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
  description: z.string().default(""),
  required: z.boolean().default(false),
  default: z.string().optional(),
});

export const JobInstanceSchema = z.object({
  params: z.record(z.string()).default({}),
  every: z.string().optional(),
});

export const CronSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  schedule: z.string().optional(),
  timezone: z.string().optional(),
  enabled: z.boolean().default(true),
  then: CronThenSchema,
  concurrency: z.enum(["skip", "parallel"]).default("skip"),
  catchUp: z.boolean().default(false),
  deliver: z.array(z.string()).default(["local"]),
  params: z.array(JobParamSchema).default([]),
  ttlMin: z.number().positive().optional(),
  instances: z.array(JobInstanceSchema).default([]),
});

export const WebhookVerifySchema = z.union([
  z.object({ kind: z.literal("hmac-sha256"), header: z.string().min(1), prefix: z.string().default("") }),
  z.object({ provider: z.string().min(1) }),
]);

export const WebhookSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  secret: z.string().optional(),
  signature: z.enum(WEBHOOK_SIGNATURES).optional(),
  signatureHeader: z.string().optional(),
  signaturePrefix: z.string().default(""),
  verify: WebhookVerifySchema.optional(),
  parser: z.string().optional(),
  deliveryHeader: z.string().optional(),
  events: z.array(z.string()).default([]),
  eventHeader: z.string().optional(),
  filter: FilterSchema,
  transform: ScriptRefSchema.optional(),
  prompt: z.string().optional(),
  then: z.array(WebhookThenSchema).default([]),
  deliver: z.array(z.string()).default([]),
  deliverOnly: z.boolean().default(false),
  coalesce: z.object({ key: z.string().min(1), windowSec: z.number().positive(), maxWaitSec: z.number().positive().optional() }).optional(),
  rateLimitPerMin: z.number().int().positive().optional(),
  enabled: z.boolean().default(true),
});

export const NotifierSchema = ScriptFieldsSchema.extend({
  id: z.string(),
  description: z.string().default(""),
  timeoutSec: z.number().positive().default(30),
  events: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
});

export type JobParam = z.infer<typeof JobParamSchema>;
export type JobInstance = z.infer<typeof JobInstanceSchema>;
export type CronJob = z.infer<typeof CronSchema>;
export type CronThen = z.infer<typeof CronThenSchema>;
export type Webhook = z.infer<typeof WebhookSchema>;
export type WebhookThen = z.infer<typeof WebhookThenSchema>;
export type Notifier = z.infer<typeof NotifierSchema>;
