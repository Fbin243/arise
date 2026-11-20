import { NOTIFY_KINDS, WEBHOOK_SIGNATURES } from "@arise/sdk";
import { z } from "zod";

export const ACCESS = ["read-only", "worktree-write"] as const;

export const BotSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  role: z.string().default(""),
  model: z.string(),
  description: z.string().default(""),
  access: z.enum(ACCESS).default("read-only"),
  system: z.string().default(""),
  aliases: z.array(z.string()).default([]),
  fallbackModels: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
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

export const CORE_STEP_KINDS = ["agent", "shell", "approval", "wait", "notify", "script"] as const;

const DEFAULT_SCRIPT_TIMEOUT = 300;

export const ScriptFieldsSchema = z.object({
  run: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
  timeoutSec: z.number().positive().default(DEFAULT_SCRIPT_TIMEOUT),
});

export const ScriptRefSchema = z.union([z.string().min(1), ScriptFieldsSchema]);

export type ScriptFields = z.infer<typeof ScriptFieldsSchema>;
export type ScriptRef = z.infer<typeof ScriptRefSchema>;

export function scriptFieldsOf(ref: ScriptRef): ScriptFields {
  return typeof ref === "string" ? { run: ref, args: [], env: {}, timeoutSec: DEFAULT_SCRIPT_TIMEOUT } : ref;
}

export const LoopRuleSchema = z.object({
  goto: z.string(),
  prompt: z.string().default("{{detail}}"),
  commit: z.string().optional(),
  maxLoops: z.number().int().nonnegative().optional(),
  exhausted: z.string().optional(),
});

export const EventRefSchema = z.object({
  event: z.string().min(1),
  match: z.record(z.unknown()).default({}),
});

export const PollSchema = z.object({
  every: z.string().min(1),
  probe: z.string().min(1),
  with: z.record(z.unknown()).default({}),
});

export const ReactSchema = EventRefSchema.extend({
  bot: z.string().min(1),
  prompt: z.string().default("{{event.text}}"),
  commit: z.string().optional(),
  push: z.boolean().default(false),
});

export const RetrySchema = z.object({
  max: z.number().int().nonnegative().optional(),
  backoffSec: z.array(z.number().positive()).min(1).optional(),
});

const OnInputSchema = z.object({
  fail: LoopRuleSchema.optional(),
  revise: LoopRuleSchema.optional(),
  changes: LoopRuleSchema.optional(),
  timeout: LoopRuleSchema.optional(),
});

export interface StepRules {
  fail?: LoopRule;
  revise?: LoopRule;
  timeout?: LoopRule;
}

const OnSchema = OnInputSchema.transform((v): StepRules => {
  const revise = v.revise ?? v.changes;
  return {
    ...(v.fail === undefined ? {} : { fail: v.fail }),
    ...(revise === undefined ? {} : { revise }),
    ...(v.timeout === undefined ? {} : { timeout: v.timeout }),
  };
});

export const StepSchema = z.object({
  id: z.string(),
  kind: z.string().min(1),
  stage: z.string().optional(),
  needs: z.array(z.string()).default([]),
  bot: z.string().optional(),
  prompt: z.string().default(""),
  commit: z.string().optional(),
  verdict: z.string().optional(),
  emit: z.string().optional(),
  resume: z.boolean().default(false),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  mcps: z.array(z.string()).default([]),
  watchers: z.unknown().optional(),
  until: z.union([EventRefSchema, z.array(EventRefSchema)]).optional(),
  failOn: z.union([EventRefSchema, z.array(EventRefSchema)]).optional(),
  poll: PollSchema.optional(),
  react: z.array(ReactSchema).default([]),
  run: z.string().optional(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
  timeoutSec: z.number().positive().optional(),
  timeoutMin: z.number().nonnegative().optional(),
  idleMin: z.number().nonnegative().optional(),
  maxWaitMin: z.number().positive().optional(),
  remindMin: z.number().positive().optional(),
  retry: RetrySchema.optional(),
  every: z.string().optional(),
  with: z.record(z.unknown()).default({}),
  on: OnSchema.default({}),
});

export const PipelineLimitsSchema = z.object({
  maxFixLoops: z.number().int().nonnegative().optional(),
  maxMinutes: z.number().positive().optional(),
  maxCostPerQuestUsd: z.number().positive().optional(),
});

export const PipelineSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  limits: PipelineLimitsSchema.optional(),
  steps: z.array(StepSchema).min(1),
  enabled: z.boolean().default(true),
});

export type Bot = z.infer<typeof BotSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type Tool = z.infer<typeof ToolSchema>;
export type Mcp = z.infer<typeof McpSchema>;
export type EventRef = z.infer<typeof EventRefSchema>;
export type Poll = z.infer<typeof PollSchema>;
export type ReactRule = z.infer<typeof ReactSchema>;
export type LoopRule = z.infer<typeof LoopRuleSchema>;
export type RetryPolicy = z.infer<typeof RetrySchema>;
export type Step = z.infer<typeof StepSchema>;
export type StepKindId = string;
export type PipelineDef = z.infer<typeof PipelineSchema>;
export type PipelineLimits = z.infer<typeof PipelineLimitsSchema>;

const RepoRefSchema = z.string().optional();

export const CronActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pipeline"),
    pipeline: z.string().min(1),
    repo: RepoRefSchema,
    prompt: z.string().default("{{title}}"),
    facts: z.record(z.unknown()).default({}),
  }),
  z.object({
    kind: z.literal("agent"),
    bot: z.string().min(1),
    prompt: z.string().min(1),
    skills: z.array(z.string()).default([]),
    model: z.string().optional(),
    workdir: z.string().optional(),
    repo: RepoRefSchema,
  }),
  ScriptFieldsSchema.extend({ kind: z.literal("script"), repo: RepoRefSchema }),
]);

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
  action: CronActionSchema,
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

const FilterSchema = z.record(z.unknown()).default({});

export const WebhookActionSchema = z.union([
  z.object({
    emit: z.string().min(1),
    payloadMap: z.record(z.string()).default({}),
    key: z.string().optional(),
    filter: FilterSchema,
  }),
  z.object({
    pipeline: z.string().min(1),
    repo: RepoRefSchema,
    prompt: z.string().default("{{payload.title}}"),
    facts: z.record(z.unknown()).default({}),
    filter: FilterSchema,
  }),
  z.object({
    cron: z.string().min(1),
    filter: FilterSchema,
  }),
  z.object({
    agent: z.string().min(1),
    prompt: z.string().optional(),
    skills: z.array(z.string()).default([]),
    model: z.string().optional(),
    workdir: z.string().optional(),
    repo: RepoRefSchema,
    filter: FilterSchema,
  }),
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
  actions: z.array(WebhookActionSchema).default([]),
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
  events: z.array(z.enum(NOTIFY_KINDS)).default([]),
  enabled: z.boolean().default(true),
});

export type JobParam = z.infer<typeof JobParamSchema>;
export type JobInstance = z.infer<typeof JobInstanceSchema>;
export type CronJob = z.infer<typeof CronSchema>;
export type CronAction = z.infer<typeof CronActionSchema>;
export type Webhook = z.infer<typeof WebhookSchema>;
export type Notifier = z.infer<typeof NotifierSchema>;
export type WebhookAction = z.infer<typeof WebhookActionSchema>;

export const REGISTRY_KINDS = ["bots", "skills", "tools", "mcps", "pipelines", "cron", "webhooks", "notifiers"] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

export interface RegistryValues {
  bots: Bot;
  skills: Skill;
  tools: Tool;
  mcps: Mcp;
  pipelines: PipelineDef;
  cron: CronJob;
  webhooks: Webhook;
  notifiers: Notifier;
}

export const SCHEMAS = {
  bots: BotSchema,
  skills: SkillSchema,
  tools: ToolSchema,
  mcps: McpSchema,
  pipelines: PipelineSchema,
  cron: CronSchema,
  webhooks: WebhookSchema,
  notifiers: NotifierSchema,
} as const;
