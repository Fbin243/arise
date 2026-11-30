import { durationMs, rateText } from "../registry/schemas/common.js";
import type { CronJob } from "../registry/schemas/cron.js";
import type { TriggerDef } from "../registry/schemas/trigger.js";
import type { Webhook, WebhookThen } from "../registry/schemas/webhook.js";
import type { WatcherFile } from "../registry/schemas/watcher.js";
import type { NewTrigger } from "../store/triggers.js";
import { conditionOf } from "./match.js";

function whenOf(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

function debounceMs(text: string | undefined, windowSec: number | undefined): number | null {
  if (text !== undefined) return durationMs(text);
  return windowSec === undefined ? null : windowSec * 1000;
}

function callIfExpr(call: WebhookThen): string | null {
  return Object.keys(call.filter).length > 0 ? JSON.stringify(call.filter) : null;
}

function compiledWebhookThen(hook: Webhook, call: WebhookThen): Record<string, unknown> {
  const withValue = { ...call.with };
  if (call.uses === "agent" && hook.prompt !== undefined && (typeof withValue["prompt"] !== "string" || withValue["prompt"] === "")) {
    withValue["prompt"] = hook.prompt;
  }
  return {
    uses: call.uses,
    with: withValue,
    ...(hook.prompt === undefined ? {} : { prompt: hook.prompt }),
    ...(hook.deliver.length === 0 ? {} : { deliver: hook.deliver }),
  };
}

export function triggerFromDef(def: TriggerDef, source = "yaml"): NewTrigger {
  return {
    id: def.id,
    source,
    when: whenOf(def.when),
    ifExpr: conditionOf(def),
    filterScript: def.filter ?? null,
    dedupeKey: def.dedupeKey ?? null,
    debounceMs: debounceMs(def.debounce, undefined),
    rateLimit: def.rateLimit === undefined ? null : rateText(def.rateLimit),
    concurrency: def.concurrency ?? null,
    then: def.then,
  };
}

export function triggersFromWebhook(hook: Webhook): NewTrigger[] {
  if (hook.then.length === 0 || hook.deliverOnly) return [];
  const rate = hook.rateLimitPerMin === undefined ? null : `${String(hook.rateLimitPerMin)}/m`;
  const source = `webhook:${hook.id}`;
  const stage: NewTrigger = {
    id: source,
    source,
    when: [`hook.${hook.id}`],
    ifExpr: null,
    filterScript: null,
    dedupeKey: hook.coalesce?.key ?? null,
    debounceMs: debounceMs(undefined, hook.coalesce?.windowSec),
    maxWaitMs: hook.coalesce?.maxWaitSec === undefined ? null : hook.coalesce.maxWaitSec * 1000,
    rateLimit: rate,
    concurrency: null,
    then: { stage: "webhook" },
  };
  const calls = hook.then.map((then, i) => ({
    id: `${source}:${String(i)}`,
    source,
    when: [then.when ?? `hook.${hook.id}.ready`],
    ifExpr: callIfExpr(then),
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    rateLimit: null,
    concurrency: 1,
    then: compiledWebhookThen(hook, then),
  }));
  return [stage, ...calls];
}

export function triggerFromCron(job: CronJob): NewTrigger {
  return {
    id: `cron:${job.id}`,
    source: `cron:${job.id}`,
    when: [`cron.${job.id}`],
    ifExpr: null,
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    rateLimit: null,
    concurrency: job.concurrency === "skip" ? 1 : null,
    then: { uses: job.then.uses, with: job.then.with },
  };
}

export function triggerFromWatcher(file: WatcherFile): NewTrigger | undefined {
  if (file.then === undefined) return undefined;
  return {
    id: `watcher:${file.id}`,
    source: `watcher:${file.id}`,
    when: file.emits.length > 0 ? file.emits : [`watch.${file.id}`],
    ifExpr: null,
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    rateLimit: null,
    concurrency: 1,
    then: file.then,
  };
}

export type TriggerOrigin = "managed" | "cron" | "webhook" | "watcher" | "wait" | "other";

const DERIVED_PREFIXES = ["cron", "webhook", "watcher", "wait"] as const;

export function triggerOrigin(source: string): { origin: TriggerOrigin; owner: string | null } {
  if (source === "yaml") return { origin: "managed", owner: null };
  for (const prefix of DERIVED_PREFIXES) {
    if (source.startsWith(`${prefix}:`)) return { origin: prefix, owner: source.slice(prefix.length + 1) };
  }
  return { origin: "other", owner: null };
}
