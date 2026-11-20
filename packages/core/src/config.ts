import { z } from "zod";
import { parse } from "yaml";
import { isRaw, normalizeConfig } from "./registry/normalize.js";

export const AgentOverrideSchema = z.object({
  name: z.string().optional(),
  role: z.string().optional(),
  model: z.string().optional(),
  description: z.string().optional(),
  access: z
    .string()
    .regex(/^(?:read-only|[a-z]+-write)$/)
    .optional(),
  permissions: z.object({ workspace: z.enum(["read", "write"]) }).optional(),
  system: z.string().optional(),
  enabled: z.boolean().optional(),
});

export type AgentOverride = z.infer<typeof AgentOverrideSchema>;

export const LabelLimitSchema = z.object({
  maxConcurrent: z.number().int().positive().optional(),
  maxCostPerDayUsd: z.number().positive().optional(),
});

export type LabelLimit = z.infer<typeof LabelLimitSchema>;

export const ConfigSchema = z.object({
  guardrails: z.array(z.string()).default([]),
  pipeline: z.string().optional(),
  agents: z.record(AgentOverrideSchema).default({}),
  workspace: z.object({ base: z.string().default("main"), keep: z.boolean().default(false) }).default({}),
  summarizer: z.object({ model: z.string().default("anthropic/claude-haiku-5-5") }).default({}),
  limits: z
    .object({
      maxConcurrent: z.number().int().positive().default(2),
      maxFixLoops: z.number().int().nonnegative().default(3),
      maxMinutes: z.number().positive().default(60),
      maxCostPerQuestUsd: z.number().positive().default(5),
      maxCostPerDayUsd: z.number().positive().default(20),
      stepTimeoutMin: z.number().nonnegative().default(90),
      stepIdleMin: z.number().nonnegative().default(30),
      byLabel: z.record(z.record(LabelLimitSchema)).default({}),
      semaphores: z
        .object({
          global: z.number().int().positive().optional(),
          agent: z.record(z.number().int().positive()).default({}),
          model: z.record(z.number().int().positive()).default({}),
          runtime: z.record(z.number().int().positive()).default({}),
        })
        .default({}),
    })
    .default({}),
  recovery: z
    .object({
      maxAutoResume: z.number().int().nonnegative().default(2),
      retry: z
        .object({
          max: z.number().int().nonnegative().default(3),
          backoffSec: z.array(z.number().positive()).min(1).default([30, 120, 480]),
        })
        .default({}),
      quotaCooldownMin: z.number().nonnegative().default(30),
      maxQuotaPauses: z.number().int().nonnegative().default(6),
      remindMin: z.number().nonnegative().default(60),
      watcherStaleFactor: z.number().positive().default(3),
      watchdogMin: z.number().positive().default(5),
    })
    .default({}),
  notify: z.object({ locale: z.string().default("vi") }).default({}),
  modules: z.record(z.record(z.unknown())).default({}),
  llm: z
    .object({
      providers: z
        .record(
          z
            .object({
              baseURL: z.string().optional(),
              apiKey: z.string().optional(),
            })
            .strict(),
        )
        .default({}),
    })
    .default({}),
});

export type AriseConfig = z.infer<typeof ConfigSchema>;

export function moduleSettings(config: AriseConfig): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(config.modules).map(([id, cfg]) => [id, { ...cfg }]));
}

export function parseConfigObject(raw: unknown): { config: AriseConfig; notes: string[] } {
  const normalized = normalizeConfig(isRaw(raw) ? raw : {});
  return { config: ConfigSchema.parse(normalized.raw), notes: normalized.notes };
}

export function parseConfig(yamlText: string): AriseConfig {
  return parseConfigObject(parse(yamlText) ?? {}).config;
}
