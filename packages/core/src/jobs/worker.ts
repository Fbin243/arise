import { randomUUID } from "node:crypto";
import type { JobRow } from "../store/jobs.js";
import type { Store } from "../store/index.js";
import { jobBindings } from "../telemetry/bindings.js";
import { METRICS } from "../telemetry/metrics.js";
import { Telemetry } from "../telemetry/telemetry.js";
import { jobBackoffMs } from "./backoff.js";

export type JobHandler = (job: JobRow) => Promise<void>;

export interface WorkerOptions {
  owner?: string;
  now?: () => number;
  random?: () => number;
  maxAttempts?: number;
  leaseMs?: number;
  batch?: number;
  onFail?: (job: JobRow, detail: string) => void;
  telemetry?: Telemetry;
}

export class JobWorker {
  private readonly owner: string;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly maxAttempts: number;
  private readonly leaseMs: number;
  private readonly batch: number;
  private readonly telemetry: Telemetry;
  private readonly pending = new Set<Promise<void>>();
  private paused = false;
  onFail: ((job: JobRow, detail: string) => void) | undefined;

  constructor(
    private readonly store: Store,
    private readonly handlers: Record<string, JobHandler>,
    opts: WorkerOptions = {},
  ) {
    this.owner = opts.owner ?? "worker";
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.maxAttempts = opts.maxAttempts ?? 8;
    this.leaseMs = opts.leaseMs ?? 30_000;
    this.batch = opts.batch ?? 32;
    this.onFail = opts.onFail;
    this.telemetry = opts.telemetry ?? Telemetry.silent();
  }

  handle(kind: string, handler: JobHandler): void {
    this.handlers[kind] = handler;
  }

  enqueue(job: { kind: string; payload: Record<string, unknown>; runAt?: number; dedupeKey?: string }): string | undefined {
    return this.store.jobs.enqueue({
      kind: job.kind,
      payload: job.payload,
      runAt: job.runAt ?? this.now(),
      ...(job.dedupeKey === undefined ? {} : { dedupeKey: job.dedupeKey }),
    });
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  get inflight(): number {
    return this.pending.size;
  }

  async tick(fixed?: number): Promise<string[]> {
    const ran: string[] = [];
    for (let n = 0; n < this.batch && !this.paused; n++) {
      const now = fixed ?? this.now();
      const owner = `${this.owner}:${randomUUID()}`;
      const job = this.store.jobs.claim(owner, now, this.leaseMs);
      if (job === undefined) break;
      ran.push(job.id);
      await this.execute(job, owner, now);
    }
    return ran;
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  private fail(job: JobRow, owner: string, detail: string): void {
    if (this.store.jobs.fail(job.id, detail, owner) === "failed") this.onFail?.(job, detail);
  }

  private keepLease(job: JobRow, owner: string): () => void {
    const every = Math.max(1, Math.floor(this.leaseMs / 3));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const beat = (): void => {
      if (!this.store.jobs.renew(job.id, owner, this.now() + this.leaseMs)) return;
      timer = setTimeout(beat, every);
    };
    timer = setTimeout(beat, every);
    return () => {
      clearTimeout(timer);
    };
  }

  private observe(job: JobRow, handler: JobHandler): Promise<void> {
    const waited = Math.max(0, this.now() - job.runAt) / 1000;
    this.telemetry.metrics.observe(METRICS.jobWait, { kind: job.kind }, waited);
    return this.telemetry.scoped(
      "job.run",
      {
        bindings: jobBindings(this.store, job),
        attributes: { "job.id": job.id, "job.kind": job.kind, "job.attempt": job.attempts },
      },
      async (span) => {
        const started = Date.now();
        this.telemetry.log.debug({ kind: job.kind, waited_s: waited }, "job started");
        try {
          await handler(job);
        } catch (e) {
          span.fail(e instanceof Error ? e.message : String(e));
          throw e;
        } finally {
          this.telemetry.metrics.observe(METRICS.jobRun, { kind: job.kind }, (Date.now() - started) / 1000);
        }
      },
    );
  }

  private finished(job: JobRow, outcome: "ok" | "retry" | "failed", detail?: string): void {
    this.telemetry.metrics.count(METRICS.jobs, { kind: job.kind, outcome });
    if (outcome === "ok") return;
    const log = this.telemetry.log.child(jobBindings(this.store, job));
    const fields = { kind: job.kind, attempts: job.attempts, error: detail };
    if (outcome === "retry") log.warn(fields, "job will be retried");
    else log.error(fields, "job failed for good");
  }

  private async execute(job: JobRow, owner: string, now: number): Promise<void> {
    const handler = this.handlers[job.kind];
    if (handler === undefined) {
      this.fail(job, owner, `unknown kind ${job.kind}`);
      this.finished(job, "failed", `unknown kind ${job.kind}`);
      return;
    }
    if (job.attempts > this.maxAttempts) {
      const detail = `gave up after ${String(job.attempts - 1)} interrupted or failed attempts`;
      this.fail(job, owner, detail);
      this.finished(job, "failed", detail);
      return;
    }
    const work = this.observe(job, handler);
    this.pending.add(work);
    const release = this.keepLease(job, owner);
    try {
      await work;
      this.store.jobs.complete(job.id, owner);
      this.finished(job, "ok");
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (job.attempts >= this.maxAttempts) {
        this.fail(job, owner, detail);
        this.finished(job, "failed", detail);
        return;
      }
      this.store.jobs.retry(job.id, Math.max(now, this.now()) + jobBackoffMs(job.attempts, this.random), owner, detail);
      this.finished(job, "retry", detail);
    } finally {
      release();
      this.pending.delete(work);
    }
  }
}
