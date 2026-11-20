import { z } from "zod";
import { CronSchema, NotifierSchema, WebhookSchema } from "./automation-schemas.js";
import type { CronJob, Notifier, Webhook } from "./automation-schemas.js";
import { RuntimeFileSchema, type RuntimeFile } from "./runtime-schema.js";
import { TriggerSchema, WatcherFileSchema, type TriggerDef, type WatcherFile } from "../triggers/schema.js";

export const WORKSPACE_ACCESS = ["read", "write"] as const;

export const AgentSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  role: z.string().default(""),
  model: z.string(),
  runtime: z.string().default("opencode"),
  runtimeOptions: z
    .object({
      opencode: z
        .object({
          tools: z
            .union([z.record(z.boolean()), z.array(z.string())])
            .default({})
            .transform((value) => (Array.isArray(value) ? Object.fromEntries(value.map((id) => [id, true] as const)) : value)),
        })
        .default({}),
    })
    .catchall(z.record(z.unknown()))
    .default({}),
  guardrails: z.array(z.string()).default([]),
  deliver: z.array(z.string()).default([]),
  description: z.string().default(""),
  permissions: z.object({ workspace: z.enum(WORKSPACE_ACCESS).default("read") }).default({}),
  system: z.string().default(""),
  aliases: z.array(z.string()).default([]),
  fallbackModels: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  mcps: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
});

export const SkillSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().default(""),
  body: z.string().default(""),
  enabled: z.boolean().default(true),
});

export const ToolSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  command: z.string(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
  enabled: z.boolean().default(true),
});

export const McpSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  url: z.string().optional(),
  env: z.record(z.string()).default({}),
  headers: z.record(z.string()).default({}),
  enabled: z.boolean().default(true),
});

export const LoopRuleSchema = z.object({
  goto: z.string(),
  prompt: z.string().default("{{detail}}"),
  checkpoint: z.string().optional(),
  maxLoops: z.number().int().nonnegative().optional(),
  exhausted: z.string().optional(),
});

export const EventRefSchema = z.object({
  event: z.string().min(1),
  match: z.record(z.unknown()).default({}),
  if: z.union([z.string(), z.record(z.unknown())]).optional(),
});

export const PollSchema = z.object({
  every: z.string().min(1),
  probe: z.string().min(1),
  with: z.record(z.unknown()).default({}),
});

export const WatchCallSchema = z.object({
  uses: z.string().min(1),
  with: z.record(z.unknown()).default({}),
  every: z.string().optional(),
});

export const ReactSchema = EventRefSchema.extend({
  agent: z.string().min(1),
  prompt: z.string().default("{{event.text}}"),
  checkpoint: z.string().optional(),
  publish: z.boolean().default(false),
});

export const RetrySchema = z.object({
  max: z.number().int().nonnegative().optional(),
  backoffSec: z.array(z.number().positive()).min(1).optional(),
});

export interface StepRules {
  fail?: LoopRule;
  revise?: LoopRule;
  timeout?: LoopRule;
}

const OnSchema = z
  .object({
    fail: LoopRuleSchema.optional(),
    revise: LoopRuleSchema.optional(),
    changes: LoopRuleSchema.optional(),
    timeout: LoopRuleSchema.optional(),
  })
  .strict()
  .transform((v): StepRules => {
    const revise = v.revise ?? v.changes;
    return {
      ...(v.fail === undefined ? {} : { fail: v.fail }),
      ...(revise === undefined ? {} : { revise }),
      ...(v.timeout === undefined ? {} : { timeout: v.timeout }),
    };
  });

export const STEP_BASE_KEYS = [
  "id",
  "uses",
  "with",
  "stage",
  "needs",
  "on",
  "retry",
  "timeoutMin",
  "idleMin",
  "maxWaitMin",
  "remindMin",
  "emit",
  "resume",
  "onlyOnLoop",
] as const;

export const StepSchema = z
  .object({
    id: z.string(),
    uses: z.string().min(1),
    with: z.record(z.unknown()).default({}),
    stage: z.string().optional(),
    needs: z.array(z.string()).default([]),
    emit: z.string().optional(),
    resume: z.boolean().default(false),
    onlyOnLoop: z.boolean().default(false),
    timeoutMin: z.number().nonnegative().optional(),
    idleMin: z.number().nonnegative().optional(),
    maxWaitMin: z.number().positive().optional(),
    remindMin: z.number().positive().optional(),
    retry: RetrySchema.optional(),
    on: OnSchema.default({}),
  })
  .strict();

export const PipelineLimitsSchema = z.object({
  maxFixLoops: z.number().int().nonnegative().optional(),
  maxMinutes: z.number().positive().optional(),
  maxCostPerQuestUsd: z.number().positive().optional(),
});

export const PipelineSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  guardrails: z.array(z.string()).default([]),
  deliver: z.array(z.string()).default([]),
  limits: PipelineLimitsSchema.optional(),
  steps: z.array(StepSchema).min(1),
  enabled: z.boolean().default(true),
});

export type Agent = z.infer<typeof AgentSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type Tool = z.infer<typeof ToolSchema>;
export type Mcp = z.infer<typeof McpSchema>;
export type EventRef = z.infer<typeof EventRefSchema>;
export type Poll = z.infer<typeof PollSchema>;
export type ReactRule = z.infer<typeof ReactSchema>;
export type LoopRule = z.infer<typeof LoopRuleSchema>;
export type RetryPolicy = z.infer<typeof RetrySchema>;
export type Step = z.infer<typeof StepSchema>;
export type PipelineDef = z.infer<typeof PipelineSchema>;
export type PipelineLimits = z.infer<typeof PipelineLimitsSchema>;

export const REGISTRY_KINDS = [
  "agents",
  "skills",
  "tools",
  "mcps",
  "pipelines",
  "cron",
  "webhooks",
  "notifiers",
  "channels",
  "runtimes",
  "triggers",
  "watchers",
] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

export interface RegistryValues {
  agents: Agent;
  skills: Skill;
  tools: Tool;
  mcps: Mcp;
  pipelines: PipelineDef;
  cron: CronJob;
  webhooks: Webhook;
  notifiers: Notifier;
  channels: Notifier;
  runtimes: RuntimeFile;
  triggers: TriggerDef;
  watchers: WatcherFile;
}

export const SCHEMAS = {
  agents: AgentSchema,
  skills: SkillSchema,
  tools: ToolSchema,
  mcps: McpSchema,
  pipelines: PipelineSchema,
  cron: CronSchema,
  webhooks: WebhookSchema,
  notifiers: NotifierSchema,
  channels: NotifierSchema,
  runtimes: RuntimeFileSchema,
  triggers: TriggerSchema,
  watchers: WatcherFileSchema,
} as const;
