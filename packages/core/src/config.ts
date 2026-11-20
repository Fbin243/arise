import { z } from "zod";
import { parse } from "yaml";

export const AgentOverrideSchema = z.object({
  name: z.string().optional(),
  role: z.string().optional(),
  model: z.string().optional(),
  description: z.string().optional(),
  access: z.enum(["read-only", "worktree-write"]).optional(),
  permissions: z.object({ workspace: z.enum(["read", "write"]) }).optional(),
  system: z.string().optional(),
  enabled: z.boolean().optional(),
});

export type AgentOverride = z.infer<typeof AgentOverrideSchema>;

export const ConfigSchema = z.object({
  guardrails: z.array(z.string()).default([]),
  pipeline: z.string().optional(),
  agents: z.record(AgentOverrideSchema).default({}),
  workspace: z.object({ baseBranch: z.string().default("main") }).default({}),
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
  integrations: z.record(z.record(z.unknown())).default({}),
  extensions: z.record(z.record(z.unknown())).optional(),
});

export type AriseConfig = z.infer<typeof ConfigSchema>;

export function integrationSettings(config: AriseConfig): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [id, cfg] of Object.entries(config.extensions ?? {})) out[id] = { ...cfg };
  for (const [id, cfg] of Object.entries(config.integrations)) out[id] = { ...(out[id] ?? {}), ...cfg };
  return out;
}

export function parseConfig(yamlText: string): AriseConfig {
  return ConfigSchema.parse(parse(yamlText) ?? {});
}
