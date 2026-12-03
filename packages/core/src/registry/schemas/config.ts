import { z } from "zod";
import { WORKSPACE_ACCESS } from "./agent.js";
import { RoutesSchema } from "./route.js";

export const CONFIG_VERSION = 1;

export const AgentOverrideSchema = z.strictObject({
  name: z.string().optional(),
  role: z.string().optional(),
  model: z.string().min(1).optional(),
  description: z.string().optional(),
  permissions: z.strictObject({ workspace: z.enum(WORKSPACE_ACCESS) }).optional(),
  system: z.string().optional(),
  enabled: z.boolean().optional(),
});

export const LabelLimitSchema = z.strictObject({
  maxConcurrent: z.number().int().positive().optional(),
  maxCostPerDayUsd: z.number().positive().optional(),
});

const SemaphoresSchema = z.strictObject({
  global: z.number().int().positive().optional(),
  agent: z.record(z.string(), z.number().int().positive()).default({}),
  model: z.record(z.string(), z.number().int().positive()).default({}),
  runtime: z.record(z.string(), z.number().int().positive()).default({}),
});

const LimitsSchema = z.strictObject({
  maxConcurrent: z.number().int().positive().default(2),
  maxFixLoops: z.number().int().nonnegative().default(3),
  maxMinutes: z.number().positive().default(60),
  maxCostPerQuestUsd: z.number().positive().default(5),
  maxCostPerDayUsd: z.number().positive().default(20),
  stepTimeoutMin: z.number().nonnegative().default(90),
  stepIdleMin: z.number().nonnegative().default(30),
  byLabel: z.record(z.string(), z.record(z.string(), LabelLimitSchema)).default({}),
  semaphores: SemaphoresSchema.prefault({}),
});

const RecoverySchema = z.strictObject({
  maxAutoResume: z.number().int().nonnegative().default(2),
  retry: z
    .strictObject({
      max: z.number().int().nonnegative().default(3),
      backoffSec: z.array(z.number().positive()).min(1).default([30, 120, 480]),
    })
    .prefault({}),
  quotaCooldownMin: z.number().nonnegative().default(30),
  maxQuotaPauses: z.number().int().nonnegative().default(6),
  remindMin: z.number().nonnegative().default(60),
  watcherStaleFactor: z.number().positive().default(3),
  watchdogMin: z.number().positive().default(5),
});

const ObservabilitySchema = z.strictObject({
  otlp: z
    .strictObject({
      enabled: z.boolean().default(false),
      endpoint: z.string().optional(),
      serviceName: z.string().default("arise"),
      headerEnv: z.record(z.string(), z.string()).default({}),
    })
    .prefault({}),
});

const ContextLimitSchema = z.union([z.number().int().positive(), z.string().regex(/^(?:[1-9][0-9]?|100)%$/)]);

function limitMagnitude(value: z.output<typeof ContextLimitSchema>): number {
  return typeof value === "number" ? value : Number(value.slice(0, -1));
}

const ContextBoundsSchema = z.strictObject({ min: ContextLimitSchema, max: ContextLimitSchema }).superRefine(({ min, max }, ctx) => {
  if (typeof min !== typeof max) {
    ctx.addIssue({ code: "custom", path: ["max"], message: "min and max must both use tokens or both use percentages" });
  } else if (limitMagnitude(min) > limitMagnitude(max)) {
    ctx.addIssue({ code: "custom", path: ["max"], message: "max must be greater than or equal to min" });
  }
});
const ContextEntrySchema = z
  .union([ContextBoundsSchema, ContextLimitSchema])
  .transform((entry) => (typeof entry === "object" ? entry : { min: entry, max: entry }));
const ContextLimitsSchema = z.strictObject({
  default: ContextEntrySchema.prefault(100000),
  byModel: z.record(z.string().regex(/^[^/\s#]+(?:\/[^/\s#]+)+$/, "expected a provider/model identifier"), ContextEntrySchema).default({}),
});

export const ConfigSchema = z.strictObject({
  configVersion: z
    .literal(CONFIG_VERSION, {
      error: (issue) => `configVersion ${String(issue.input)} is not supported; this arise reads configVersion ${CONFIG_VERSION}`,
    })
    .optional()
    .default(CONFIG_VERSION),
  guardrails: z.array(z.string()).default([]),
  model: z.string().min(1).optional(),
  routes: RoutesSchema.default([]),
  agents: z.record(z.string(), AgentOverrideSchema).default({}),
  workspace: z.strictObject({ base: z.string().default("main"), keep: z.boolean().default(false) }).prefault({}),
  summarizer: z.strictObject({ model: z.string().min(1).optional() }).prefault({}),
  limits: LimitsSchema.prefault({}),
  contextLimits: ContextLimitsSchema.prefault({}),
  recovery: RecoverySchema.prefault({}),
  notify: z.strictObject({ locale: z.string().default("en") }).prefault({}),
  observability: ObservabilitySchema.prefault({}),
  registry: z.strictObject({ autoReload: z.boolean().default(true) }).prefault({}),
  modules: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});

export type AriseConfig = z.output<typeof ConfigSchema>;
export type AgentOverride = z.output<typeof AgentOverrideSchema>;
export type LabelLimit = z.output<typeof LabelLimitSchema>;
