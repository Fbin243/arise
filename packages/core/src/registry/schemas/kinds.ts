import type { z } from "zod/v4";
import { type Agent, AgentSchema } from "./agent.js";
import { ActionFileSchema } from "./action.js";
import { type Channel, ChannelSchema, lowerChannel } from "./channel.js";
import { ConfigSchema } from "./config.js";
import { type CronJob, CronSchema, lowerCron } from "./cron.js";
import { EventSchemaFile } from "./event.js";
import { GuardrailSchema } from "./guardrail.js";
import { type Mcp, McpSchema } from "./mcp.js";
import { type PipelineDef, PipelineDocSchema, lowerPipeline } from "./pipeline.js";
import { type RuntimeFile, RuntimeFileSchema } from "./runtime.js";
import { type Skill, SkillSchema } from "./skill.js";
import { type Tool, ToolSchema } from "./tool.js";
import { type TriggerDef, TriggerSchema } from "./trigger.js";
import { type Webhook, WebhookSchema, lowerWebhook } from "./webhook.js";
import { type WatcherFile, WatcherFileSchema, lowerWatcher } from "./watcher.js";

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
  notifiers: Channel;
  channels: Channel;
  runtimes: RuntimeFile;
  triggers: TriggerDef;
  watchers: WatcherFile;
}

export const SCHEMAS = {
  agents: AgentSchema,
  skills: SkillSchema,
  tools: ToolSchema,
  mcps: McpSchema,
  pipelines: PipelineDocSchema,
  cron: CronSchema,
  webhooks: WebhookSchema,
  notifiers: ChannelSchema,
  channels: ChannelSchema,
  runtimes: RuntimeFileSchema,
  triggers: TriggerSchema,
  watchers: WatcherFileSchema,
} as const;

export const CONCEPT_SCHEMAS = {
  ...SCHEMAS,
  actions: ActionFileSchema,
  guardrails: GuardrailSchema,
  events: EventSchemaFile,
  config: ConfigSchema,
} as const;

export type Concept = keyof typeof CONCEPT_SCHEMAS;

export const CONCEPTS = Object.keys(CONCEPT_SCHEMAS) as Concept[];

export const SCHEMA_CONCEPTS: readonly Concept[] = CONCEPTS.filter((c) => c !== "notifiers");

type Doc<K extends RegistryKind> = z.output<(typeof SCHEMAS)[K]>;

const LOWER: { [K in RegistryKind]: (doc: Doc<K>, id: string) => RegistryValues[K] } = {
  agents: (doc, id) => ({ ...doc, id }),
  skills: (doc, id) => ({ ...doc, id }),
  tools: (doc, id) => ({ ...doc, id }),
  mcps: (doc, id) => ({ ...doc, id }),
  runtimes: (doc, id) => ({ ...doc, id }),
  triggers: (doc, id) => ({ ...doc, id }),
  pipelines: lowerPipeline,
  cron: lowerCron,
  webhooks: lowerWebhook,
  notifiers: lowerChannel,
  channels: lowerChannel,
  watchers: lowerWatcher,
};

export function lowerEntry<K extends RegistryKind>(kind: K, doc: Doc<K>, id: string): RegistryValues[K] {
  return LOWER[kind](doc, id);
}
