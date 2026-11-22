import type { ExecResult, RunStatus, TriggerRow, WebhookView } from "@arise/core";
import { recordOf, renderBraces, webhookViewOf, runScript, scriptDirs, keepHolds, leave, triggerAcquire, triggerRateOk } from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import type { QuestService, RepoRuntime } from "./quest-service.js";
import { findCron } from "./cron-jobs.js";
import { addDeliveryEvents, markDelivery, runWebhookStage } from "./webhook-stage.js";
import { resolveWebhook } from "./webhook-router.js";
import { type ThenRun, actionsOf, runThenExec, thenFromJob } from "./then-run.js";

function grouped(event: BusEvent, count: number): BusEvent {
  const nested = event.payload["payload"];
  if (count < 2 || typeof nested !== "object" || nested === null || Array.isArray(nested)) return event;
  return { ...event, payload: { ...event.payload, payload: { ...nested, coalesced: count } } };
}

function settleCron(
  engine: QuestService,
  row: TriggerRow | undefined,
  event: BusEvent,
  outcome: { status: RunStatus; detail: string; events: number },
): void {
  const runId = event.payload["runId"];
  if (typeof runId !== "string" || (row !== undefined && !row.source.startsWith("cron:"))) return;
  engine.automation.cron.settle(runId, outcome.status, outcome.detail, outcome.events);
}

export async function runTriggerThen(engine: QuestService, triggerId: string, source: BusEvent, count = 1): Promise<ExecResult> {
  const row = engine.store.triggers.get(triggerId);
  const event = row?.then["stage"] === "webhook" ? source : grouped(source, count);
  if (row === undefined) {
    engine.store.triggers.finishRun(triggerId, event.id, "skipped", Date.now());
    settleCron(engine, row, event, { status: "fail", detail: `unknown trigger ${triggerId}`, events: 0 });
    return { detail: `unknown trigger ${triggerId}`, events: 0 };
  }
  const now = Date.now();
  if (!triggerRateOk(engine.store, row, now)) {
    engine.store.triggers.finishRun(row.id, event.id, "skipped", now);
    settleCron(engine, row, event, { status: "skipped", detail: "rate limited", events: 0 });
    return { detail: "rate limited", events: 0 };
  }
  const hold = triggerAcquire(engine.store, row, event.id, now);
  if (hold === undefined) {
    throw new Error(`trigger ${row.id} at concurrency`);
  }
  const stopKeeping = keepHolds(engine.store, hold);
  try {
    if (row.then["stage"] === "webhook") {
      const staged = await runWebhookStage(engine, row, source, count);
      engine.store.triggers.finishRun(row.id, event.id, "done", Date.now());
      return staged;
    }
    const next = await applyFilter(engine, row, event);
    if (next === undefined) {
      engine.store.triggers.finishRun(row.id, event.id, "skipped", Date.now());
      settleCron(engine, row, event, { status: "skipped", detail: "filtered", events: 0 });
      return { detail: "filtered", events: 0 };
    }
    const result = await execThen(engine, row, next);
    engine.store.triggers.finishRun(row.id, event.id, "done", Date.now());
    settleCron(engine, row, event, { status: "success", detail: result.detail, events: result.events });
    if (row.source.startsWith("webhook:")) addDeliveryEvents(engine, event, result.events);
    return result;
  } catch (e) {
    engine.store.triggers.finishRun(row.id, event.id, "fail", Date.now());
    const detail = e instanceof Error ? e.message : String(e);
    if (row.source.startsWith("webhook:")) markDelivery(engine, event, { status: "error", detail });
    if (!row.source.startsWith("cron:")) throw e;
    settleCron(engine, row, event, { status: "fail", detail, events: 0 });
    return { detail, events: 0 };
  } finally {
    stopKeeping();
    leave(engine.store, hold);
  }
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function filterDirs(engine: QuestService, row: TriggerRow): string[] {
  const path = engine.config
    .runtimes()
    .map((rt) => rt.pipeline.registries.triggers.get(row.id)?.path)
    .find((found) => found !== undefined);
  return scriptDirs(path, engine.home);
}

async function applyFilter(engine: QuestService, row: TriggerRow, event: BusEvent): Promise<BusEvent | undefined> {
  if (row.filterScript === null || row.filterScript === "") return event;
  const out = await runScript(
    engine.ports.script,
    { run: row.filterScript, args: [], env: {}, timeoutSec: 300 },
    {
      kind: "webhook",
      dirs: filterDirs(engine, row),
      cwd: engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => engine.env(name),
    },
    { event: event.payload, trigger: row.id, payload: event.payload },
  );
  if (out.kind === "silent") return undefined;
  if (out.kind === "failed") throw new Error(out.detail);
  if (out.kind === "text") return { ...event, payload: { text: out.text } };
  const value = out.value;
  if (value["ignore"] === true) return undefined;
  const payload = "payload" in value ? recordOf(value["payload"]) : value;
  return { ...event, payload };
}

function optionsOf(row: TriggerRow): Record<string, unknown> {
  const uses = typeof row.then["uses"] === "string" ? row.then["uses"] : "";
  const raw = row.then["with"];
  const options: Record<string, unknown> = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? { ...raw } : {};
  const prompt = typeof row.then["prompt"] === "string" ? row.then["prompt"] : undefined;
  if (uses === "agent" && prompt !== undefined && (typeof options["prompt"] !== "string" || options["prompt"] === "")) {
    options["prompt"] = prompt;
  }
  return options;
}

function cronRun(engine: QuestService, row: TriggerRow, event: BusEvent): ThenRun | undefined {
  if (!row.source.startsWith("cron:")) return undefined;
  const key = typeof event.payload["key"] === "string" ? event.payload["key"] : row.source.slice("cron:".length);
  const job = findCron(engine.config, key);
  if (job === undefined) return undefined;
  const raw = event.payload["trigger"];
  const trigger = raw === "manual" || raw === "webhook" || raw === "quest" ? raw : "scheduled";
  const stamp = typeof event.payload["time"] === "string" ? Date.parse(event.payload["time"]) : Number.NaN;
  return thenFromJob(engine, job, Number.isNaN(stamp) ? event.createdAt : stamp, trigger);
}

function hookRepo(
  engine: QuestService,
  row: TriggerRow,
  view: WebhookView,
): { actionsRepo: string | undefined; repo: RepoRuntime | undefined } {
  const hook = row.source.startsWith("webhook:") ? resolveWebhook(engine, row.source.slice("webhook:".length)) : undefined;
  const ref = recordOf(row.then["with"])["repo"];
  const named = typeof ref === "string" ? renderBraces(ref, view) : view.repo;
  return { actionsRepo: hook?.repo?.id, repo: named === "" ? hook?.repo : engine.config.repoByRef(named) };
}

function genericRun(engine: QuestService, row: TriggerRow, event: BusEvent): ThenRun {
  const view = webhookViewOf(event.payload);
  const binding = row.waitToken == null ? undefined : engine.store.waits.get(row.waitToken);
  const boundQuest = binding === undefined ? undefined : engine.store.quests.get(binding.questId);
  const scopedRepo = boundQuest?.repo_id == null ? undefined : engine.config.repos.get(boundQuest.repo_id);
  const { repo, actionsRepo } = binding === undefined ? hookRepo(engine, row, view) : { repo: scopedRepo, actionsRepo: scopedRepo?.id };
  return {
    engine,
    ...(binding === undefined ? {} : { waitScope: { token: binding.token, triggerId: row.id, eventId: event.id } }),
    actions: actionsOf(engine, actionsRepo),
    uses: typeof row.then["uses"] === "string" ? row.then["uses"] : "",
    options: optionsOf(row),
    view,
    source: row.source,
    repo,
    vars: Object.fromEntries(Object.entries(event.payload).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : []))),
    render: (template) => renderBraces(template, view),
    scriptInput: { event: event.payload, trigger: row.id, now: new Date().toISOString() },
    deliver: stringsOf(row.then["deliver"]),
    area: row.source.startsWith("cron:") ? "cron" : "hooks",
    title: row.source.startsWith("webhook:") ? row.source.slice("webhook:".length) : row.id,
  };
}

function execThen(engine: QuestService, row: TriggerRow, event: BusEvent): Promise<ExecResult> {
  return runThenExec(cronRun(engine, row, event) ?? genericRun(engine, row, event));
}
