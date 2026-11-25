import {
  JOB_CHILD_DONE,
  JOB_CRON,
  JOB_EVENT_MATCHED,
  JOB_HANDLER,
  JOB_QUEST_ADVANCE,
  JOB_QUEST_CANCELLED,
  JOB_QUEST_RUN,
  JOB_QUEST_STOP,
  JOB_QUEST_TIMER,
  JOB_TRIGGER,
  JOB_WATCH,
  JOB_WAIT_RESOLVE,
  finishWaitResolution,
  JobWorker,
  onChildDone,
  onQuestCancelled,
  onQuestStop,
  Outbox,
  Telemetry,
  TriggerEngine,
  parsePause,
  triggerFromCron,
  triggerFromDef,
  triggerFromWatcher,
  triggersFromWebhook,
  type CronJob,
  type EventBus,
  type FlowHost,
  type JobSpec,
  type Store,
  type TriggerDef,
  type WatcherFile,
  type Webhook,
} from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import type { QuestRuntime } from "./config-runtime.js";

export function createJobs(
  store: Store,
  bus: EventBus,
  telemetry: Telemetry = Telemetry.silent(),
): { worker: JobWorker; outbox: Outbox; triggers: TriggerEngine } {
  const worker = new JobWorker(store, {}, { telemetry });
  worker.onFail = (job, detail) => {
    bus.emit(
      "arise.job.failed",
      { job: job.id, kind: job.kind, dedupeKey: job.dedupeKey ?? "", attempts: job.attempts, error: detail },
      { source: "jobs" },
    );
  };
  const triggers = new TriggerEngine(store, worker, telemetry);
  const outbox = new Outbox(store, bus, worker, triggers);
  return { worker, outbox, triggers };
}

export function compiledTriggers(
  webhooks: Iterable<Webhook>,
  crons: Iterable<CronJob>,
  watchers: Iterable<WatcherFile> = [],
  defs: Iterable<TriggerDef> = [],
) {
  const fromWatch = [...watchers].flatMap((file) => {
    const row = triggerFromWatcher(file);
    return row === undefined ? [] : [row];
  });
  const fromDefs = [...defs].filter((def) => def.enabled).map((def) => triggerFromDef(def));
  const all = [...webhooks].flatMap(triggersFromWebhook).concat([...crons].map(triggerFromCron), fromWatch, fromDefs);
  return [...new Map(all.map((row) => [row.id, row])).values()];
}

export interface JobLinks {
  stop(questId: string, reason: string): Promise<void>;
  runTrigger(triggerId: string, event: BusEvent, count: number): Promise<void>;
  findCron(key: string): JobSpec | undefined;
  runtimeOf(questId: string): QuestRuntime;
  flowHost(): FlowHost;
}

export interface JobEngine {
  links: JobLinks;
  store: Store;
  bus: EventBus;
  worker: JobWorker;
  outbox: Outbox;
  cron: {
    armAll(at?: number): void;
    fire(job: JobSpec): { done: Promise<unknown> } | undefined;
    idle(): Promise<void>;
  };
  watches: {
    records: {
      list(filter?: { status?: string }): Array<{ id: string; lastRunAt: number | null; everyMs: number }>;
    };
    claim(id: string): { id: string } | undefined;
    trigger(instance: { id: string }): unknown;
    idle(): Promise<void>;
  };
  life: {
    machine: { state(questId: string, stepId: string): string; step(questId: string, stepId: string, event: { type: "matched" }): unknown };
  };
  runtimes(): {
    dispatcher: {
      tick(now?: number): unknown;
      advance(questId: string): Promise<void>;
      continueQuest(questId: string): void;
      enqueue(questId: string): void;
    };
  }[];
  runtimeFor(q: unknown):
    | {
        dispatcher: {
          tick(now?: number): unknown;
          advance(questId: string): Promise<void>;
          continueQuest(questId: string): void;
          enqueue(questId: string): void;
        };
      }
    | undefined;
}

function flush(engine: JobEngine): void {
  engine.outbox.drain();
}

export function bindEngineJobs(engine: JobEngine): void {
  engine.worker.handle(JOB_EVENT_MATCHED, (job) => onMatched(engine, job.payload));
  engine.worker.handle(JOB_QUEST_TIMER, (job) => onTimer(engine, job.payload));
  engine.worker.handle(JOB_QUEST_ADVANCE, (job) => onAdvance(engine, job.payload));
  engine.worker.handle(JOB_QUEST_RUN, (job) => onRun(engine, job.payload));
  engine.worker.handle(JOB_TRIGGER, (job) => onTrigger(engine, job.payload));
  engine.worker.handle(JOB_CRON, (job) => onCron(engine, job.payload));
  engine.worker.handle(JOB_WATCH, (job) => onWatch(engine, job.payload));
  engine.worker.handle(JOB_HANDLER, (job) => onHandler(engine, job.payload));
  engine.worker.handle(JOB_WAIT_RESOLVE, (job) => onWaitResolve(engine, job.payload));
  engine.worker.handle(JOB_CHILD_DONE, (job) => onChildDone(engine.links.flowHost(), job.payload));
  engine.worker.handle(JOB_QUEST_STOP, (job) => onQuestStop(engine.links.flowHost(), job.payload));
  engine.worker.handle(JOB_QUEST_CANCELLED, (job) => onQuestCancelled(engine.links.flowHost(), job.payload));
  engine.bus.afterEmit = () => flush(engine);
  engine.store.afterTx = () => flush(engine);
}

async function onWaitResolve(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const token = payload["token"];
  if (typeof token !== "string") return;
  const binding = engine.store.waits.get(token);
  if (binding === undefined) return;
  const runtime = engine.links.runtimeOf(binding.questId);
  if (runtime.dispatcher.busy(binding.questId)) {
    engine.worker.enqueue({ kind: JOB_WAIT_RESOLVE, payload: { token }, runAt: Date.now() + 1000, dedupeKey: `resolve:${token}` });
    return;
  }
  if (runtime.dispatcher.terminateIfPipelineGone(binding.questId)) return;
  await finishWaitResolution(runtime.pipeline.engineDeps, runtime.pipeline.definition(binding.questId), token);
}

async function onMatched(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const questId = payload["questId"];
  const stepId = payload["stepId"];
  if (typeof questId !== "string" || typeof stepId !== "string") return;
  if (engine.life.machine.state(questId, stepId) !== "waiting") return;
  engine.life.machine.step(questId, stepId, { type: "matched" });
  const rt = engine.runtimeFor(engine.store.quests.get(questId));
  if (rt !== undefined) await rt.dispatcher.advance(questId);
}

function onTimer(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const questId = payload["questId"];
  if (typeof questId !== "string") return Promise.resolve();
  const pause = parsePause(engine.store.stepState.pause(questId));
  if (pause !== undefined && pause.until !== null && pause.until > Date.now()) {
    const stepId = payload["stepId"];
    const scope = typeof stepId === "string" ? `:${stepId}` : "";
    engine.worker.enqueue({ kind: JOB_QUEST_TIMER, payload, runAt: pause.until, dedupeKey: `${JOB_QUEST_TIMER}:${questId}${scope}` });
    return Promise.resolve();
  }
  engine.runtimeFor(engine.store.quests.get(questId))?.dispatcher.continueQuest(questId);
  return Promise.resolve();
}

function onAdvance(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const questId = payload["questId"];
  if (typeof questId !== "string") return Promise.resolve();
  const rt = engine.runtimeFor(engine.store.quests.get(questId));
  if (rt === undefined) return Promise.resolve();
  return rt.dispatcher.advance(questId);
}

function onRun(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const questId = payload["questId"];
  if (typeof questId === "string") engine.runtimeFor(engine.store.quests.get(questId))?.dispatcher.enqueue(questId);
  return Promise.resolve();
}

async function onTrigger(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const triggerId = payload["triggerId"];
  const eventId = payload["eventId"];
  if (typeof triggerId !== "string" || typeof eventId !== "string") return;
  const event = engine.store.events.get(eventId);
  if (event === undefined) return;
  const count = payload["count"];
  await engine.links.runTrigger(triggerId, event, typeof count === "number" ? count : 1);
}

function onCron(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const key = payload["key"];
  if (typeof key !== "string") return Promise.resolve();
  const job = engine.links.findCron(key);
  if (job === undefined || !job.enabled || job.template) return Promise.resolve();
  engine.cron.fire(job);
  return Promise.resolve();
}

function onHandler(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const eventId = payload["eventId"];
  if (typeof eventId !== "string") return Promise.resolve();
  const event = engine.store.events.get(eventId);
  if (event === undefined) return Promise.resolve();
  const errors = engine.bus.publish(event);
  if (errors.length > 0) return Promise.reject(errors[0]);
  return Promise.resolve();
}

function onWatch(engine: JobEngine, payload: Record<string, unknown>): Promise<void> {
  const instanceId = payload["instanceId"];
  if (typeof instanceId !== "string") return Promise.resolve();
  const inst = engine.watches.claim(instanceId);
  if (inst === undefined) return Promise.resolve();
  engine.watches.trigger(inst);
  return engine.watches.idle();
}

export function armScheduled(engine: JobEngine, at: number = Date.now()): void {
  engine.outbox.drain(at);
  engine.cron.armAll(at);
  for (const inst of engine.watches.records.list({ status: "active" })) {
    const runAt = inst.lastRunAt === null ? at : inst.lastRunAt + inst.everyMs;
    engine.worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: inst.id }, runAt, dedupeKey: `watch:${inst.id}` });
  }
  for (const run of engine.store.triggers.pendingRuns()) {
    engine.worker.enqueue({
      kind: JOB_TRIGGER,
      payload: { triggerId: run.triggerId, eventId: run.eventId },
      runAt: at,
      dedupeKey: `trigger:${run.triggerId}:${run.dedupeKey}`,
    });
  }
}

export function pumpEngine(engine: JobEngine): Promise<string[]> {
  engine.outbox.drain();
  return engine.worker.tick();
}

export function reloadTriggers(
  store: Store,
  registries: {
    webhooks: Map<string, { value: Webhook }>;
    cron: Map<string, { value: CronJob }>;
    watchers: Map<string, { value: WatcherFile }>;
    triggers: Map<string, { value: TriggerDef }>;
  },
): void {
  store.triggers.replaceAll(
    compiledTriggers(
      [...registries.webhooks.values()].map((e) => e.value),
      [...registries.cron.values()].map((e) => e.value),
      [...registries.watchers.values()].map((e) => e.value),
      [...registries.triggers.values()].map((e) => e.value),
    ),
  );
}
