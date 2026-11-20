import { WEBHOOK_SIGNATURES } from "@arise/sdk/protocol";
import { z } from "zod";

export const WORKSPACE_ACCESS = ["read", "write"] as const;

export const AgentSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  role: z.string().default(""),
  model: z.string(),
  runtime: z.string().default("opencode"),
  runtimeOptions: z.object({ opencode: z.object({ tools: z.array(z.string()).default([]) }).default({}) }).default({}),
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
  agent: z.string().min(1),
  prompt: z.string().default("{{event.text}}"),
  commit: z.string().optional(),
  push: z.boolean().default(false),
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

export const REGISTRY_KINDS = ["agents", "skills", "tools", "mcps", "pipelines", "cron", "webhooks", "notifiers", "channels"] as const;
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
} as const;
