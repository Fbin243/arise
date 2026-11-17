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

export const WatcherSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  kind: z.string(),
  intervalSec: z.number().int().positive().default(60),
  with: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
});

export const STEP_KINDS = ["plan", "agent", "verify", "shell", "vcs.open-pr", "wait", "vcs.merge", "approval", "notify"] as const;

export const LoopRuleSchema = z.object({
  goto: z.string(),
  prompt: z.string().default("{{detail}}"),
  commit: z.string().optional(),
  maxLoops: z.number().int().nonnegative().optional(),
  exhausted: z.string().optional(),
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
  watchers: z.array(z.string()).default([]),
  with: z.record(z.unknown()).default({}),
  on: z.object({ fail: LoopRuleSchema.optional(), changes: LoopRuleSchema.optional() }).default({}),
});

export const PipelineSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  steps: z.array(StepSchema).min(1),
  enabled: z.boolean().default(true),
});

export type Bot = z.infer<typeof BotSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type Tool = z.infer<typeof ToolSchema>;
export type Mcp = z.infer<typeof McpSchema>;
export type Watcher = z.infer<typeof WatcherSchema>;
export type LoopRule = z.infer<typeof LoopRuleSchema>;
export type Step = z.infer<typeof StepSchema>;
export type StepKindId = string;
export type PipelineDef = z.infer<typeof PipelineSchema>;

export const TRIGGER_KINDS = ["manual", "webhook", "schedule"] as const;

export const TriggerEventSchema = z.object({
  name: z.string().min(1),
  action: z.string().optional(),
  label: z.string().optional(),
  branch: z.string().optional(),
});

export const TriggerSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  pipeline: z.string(),
  kind: z.enum(TRIGGER_KINDS).default("manual"),
  cron: z.string().optional(),
  timezone: z.string().optional(),
  repo: z.string().optional(),
  prompt: z.string().default("{{title}}"),
  planMode: z.enum(["grill", "direct", "auto"]).optional(),
  event: TriggerEventSchema.optional(),
  enabled: z.boolean().default(true),
});

export type Trigger = z.infer<typeof TriggerSchema>;
export type TriggerEvent = z.infer<typeof TriggerEventSchema>;

export const REGISTRY_KINDS = ["bots", "skills", "tools", "mcps", "watchers", "pipelines", "triggers"] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

export interface RegistryValues {
  bots: Bot;
  skills: Skill;
  tools: Tool;
  mcps: Mcp;
  watchers: Watcher;
  pipelines: PipelineDef;
  triggers: Trigger;
}

export const SCHEMAS = {
  bots: BotSchema,
  skills: SkillSchema,
  tools: ToolSchema,
  mcps: McpSchema,
  watchers: WatcherSchema,
  pipelines: PipelineSchema,
  triggers: TriggerSchema,
} as const;
