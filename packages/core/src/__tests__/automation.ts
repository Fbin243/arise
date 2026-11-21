import { type Agent, AgentSchema } from "../registry/schemas/agent.js";
import { type CronJob, CronSchema, lowerCron } from "../registry/schemas/cron.js";
import { type TriggerDef, TriggerSchema } from "../registry/schemas/trigger.js";
import { type WatcherFile, WatcherFileSchema, lowerWatcher } from "../registry/schemas/watcher.js";
import { type Webhook, WebhookSchema, lowerWebhook } from "../registry/schemas/webhook.js";

export function cronJob(id: string, uses: string, options: Record<string, unknown>, extra: Record<string, unknown> = {}): CronJob {
  return lowerCron(CronSchema.parse({ then: { uses, with: options }, ...extra }), id);
}

export function agentDef(doc: Record<string, unknown>): Agent {
  return { ...AgentSchema.parse(doc), id: String(doc["id"] ?? "a") };
}

export function triggerDef(doc: Record<string, unknown>): TriggerDef {
  return { ...TriggerSchema.parse(doc), id: String(doc["id"] ?? "t") };
}

export function webhookDef(doc: Record<string, unknown>): Webhook {
  return lowerWebhook(WebhookSchema.parse(doc), String(doc["id"] ?? "h"));
}

export function watcherDef(doc: Record<string, unknown>): WatcherFile {
  return lowerWatcher(WatcherFileSchema.parse(doc), String(doc["id"] ?? "w"));
}
