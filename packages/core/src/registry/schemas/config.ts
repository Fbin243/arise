import { z } from "zod/v4";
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
  recovery: RecoverySchema.prefault({}),
  notify: z.strictObject({ locale: z.string().default("en") }).prefault({}),
  observability: ObservabilitySchema.prefault({}),
  modules: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  llm: z
    .strictObject({
      providers: z
        .record(
          z.string(),
          z.strictObject({
            baseURL: z.string().optional(),
            apiKey: z.string().optional(),
            pricing: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
          }),
        )
        .default({}),
    })
    .prefault({}),
});

export type AriseConfig = z.output<typeof ConfigSchema>;
export type AgentOverride = z.output<typeof AgentOverrideSchema>;
export type LabelLimit = z.output<typeof LabelLimitSchema>;
