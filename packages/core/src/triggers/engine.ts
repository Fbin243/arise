import type { BusEvent } from "@arise/sdk/plugin";
import type { JobWorker } from "../jobs/worker.js";
import { JOB_TRIGGER } from "../jobs/kinds.js";
import type { Store } from "../store/index.js";
import type { JobRow } from "../store/jobs.js";
import type { RunStart, TriggerRow } from "../store/triggers.js";
import { triggerIfMatches } from "./match.js";
import { triggerRateOk } from "./gate.js";
import { METRICS } from "../telemetry/metrics.js";
import { Telemetry } from "../telemetry/telemetry.js";
import { renderString } from "../exec/template.js";
import { renderBraces, webhookViewOf } from "../webhook.js";

const DEFAULT_MAX_WAIT_FACTOR = 10;

function dedupeOf(row: TriggerRow, event: BusEvent): string {
  if (row.dedupeKey === null || row.dedupeKey === "") return event.id;
  const vars: Record<string, unknown> = { event: event.payload, ...event.payload };
  const mustache = renderString(row.dedupeKey, vars);
  if (mustache !== row.dedupeKey) return mustache;
  return renderBraces(row.dedupeKey, webhookViewOf(event.payload));
}

function countOf(payload: Record<string, unknown> | null | undefined): number {
  const n = payload?.["count"];
  return typeof n === "number" && n > 0 ? n : 1;
}

function groupSize(state: RunStart, have: JobRow | undefined): number {
  if (state !== "pending" || have === undefined) return 1;
  if (have.leaseOwner !== null) return have.nextPayload === null ? 1 : countOf(have.nextPayload) + 1;
  return countOf(have.payload) + 1;
}

function dueAt(row: TriggerRow, state: RunStart, now: number, first: number): number {
  const wait = row.debounceMs ?? 0;
  if (state !== "pending" || row.debounceMs === null) return now + wait;
  const cap = first + (row.maxWaitMs ?? wait * DEFAULT_MAX_WAIT_FACTOR);
  return Math.max(now, Math.min(now + wait, cap));
}

export class TriggerEngine {
  constructor(
    private readonly store: Store,
    private readonly worker: JobWorker,
    private readonly telemetry: Telemetry = Telemetry.silent(),
  ) {}

  private suppressed(row: TriggerRow, event: BusEvent, reason: "dedupe" | "rate_limit"): void {
    this.telemetry.metrics.count(METRICS.triggerSuppressed, { trigger: row.id, reason });
    this.telemetry.log.info({ trigger: row.id, event: event.name, event_id: event.id, reason }, "trigger suppressed");
  }

  consider(event: BusEvent, now: number = Date.now()): string[] {
    const queued: string[] = [];
    for (const row of this.store.triggers.byEvent(event.name)) {
      if (!triggerIfMatches(row.ifExpr, event)) continue;
      if (row.waitToken != null) {
        const binding = this.store.waits.get(row.waitToken);
        if (binding === undefined || this.store.events.position(event.id) <= binding.cursor) continue;
      }
      if (!triggerRateOk(this.store, row, now)) {
        this.suppressed(row, event, "rate_limit");
        continue;
      }
      const id = this.queue(row, event, now);
      if (id !== undefined) queued.push(id);
    }
    return queued;
  }

  private queue(row: TriggerRow, event: BusEvent, now: number): string | undefined {
    const dedupeKey = dedupeOf(row, event);
    const jobKey = `trigger:${row.id}:${dedupeKey}`;
    const coalescing = row.debounceMs !== null;
    return this.store.withTx(() => {
      const state = this.store.triggers.beginRun({ triggerId: row.id, eventId: event.id, dedupeKey, at: now, rearm: coalescing });
      const have = this.store.jobs.byDedupe(jobKey);
      const duplicate = state === "seen" || (state === "pending" && have !== undefined && !coalescing);
      if (duplicate) {
        this.suppressed(row, event, "dedupe");
        return;
      }
      const first = state === "pending" ? (this.store.triggers.runOf(row.id, dedupeKey)?.at ?? now) : now;
      return this.worker.enqueue({
        kind: JOB_TRIGGER,
        payload: {
          triggerId: row.id,
          eventId: event.id,
          name: event.name,
          count: groupSize(state, have),
        },
        runAt: dueAt(row, state, now, first),
        dedupeKey: jobKey,
      });
    });
  }

  jobsFor(event: BusEvent): JobRow[] {
    return this.store.triggers.byEvent(event.name).flatMap((row) => {
      const job = this.store.jobs.byDedupe(`trigger:${row.id}:${dedupeOf(row, event)}`);
      return job === undefined ? [] : [job];
    });
  }

  expedite(event: BusEvent, now: number = Date.now()): void {
    for (const job of this.jobsFor(event)) {
      this.worker.enqueue({ kind: job.kind, payload: job.payload, runAt: now, dedupeKey: job.dedupeKey ?? job.id });
    }
  }

  get(id: string): TriggerRow | undefined {
    return this.store.triggers.get(id);
  }
}
