import { type StepOutcome, outcome } from "@arise/sdk";
import type { EngineDeps, QuestOps } from "../engine/context.js";
import type { Step } from "../registry/schemas.js";
import { classifyError } from "./classify.js";
import { stepTimeouts } from "./policy.js";

const ABORT_WAIT_MS = 5000;

export class GuardSet {
  private readonly forces = new Map<string, Set<(reason: string) => void>>();

  add(questId: string, force: (reason: string) => void): () => void {
    const set = this.forces.get(questId) ?? new Set<(reason: string) => void>();
    set.add(force);
    this.forces.set(questId, set);
    return () => {
      set.delete(force);
      if (set.size === 0) this.forces.delete(questId);
    };
  }

  force(questId: string, reason: string): number {
    const active = [...(this.forces.get(questId) ?? [])];
    for (const f of active) f(reason);
    return active.length;
  }

  active(questId: string): boolean {
    return this.forces.has(questId);
  }
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function minutes(ms: number): string {
  const m = ms / 60000;
  return m >= 1 ? `${String(Math.round(m * 10) / 10)}m` : `${String(Math.round(ms / 1000))}s`;
}

type Breach = { kind: "timeout"; detail: string } | { kind: "budget" };

async function abortSessions(d: EngineDeps, ids: string[]): Promise<void> {
  const aborts = Promise.allSettled(ids.map((id) => d.ports.runtime.abort(id)));
  await Promise.race([aborts, new Promise((r) => setTimeout(r, ABORT_WAIT_MS))]);
}

function classified(e: unknown): StepOutcome | undefined {
  const text = messageOf(e);
  const kind = classifyError(text);
  if (kind === "transient") return outcome("retry", text.slice(0, 500));
  if (kind === "quota") return outcome("pause", text.slice(0, 500));
  return undefined;
}

export interface GuardArgs {
  d: EngineDeps;
  ops: QuestOps;
  step: Step;
  guards: GuardSet;
  tickMs: number;
  run: () => Promise<StepOutcome>;
}

export function guardedRun(a: GuardArgs): Promise<StepOutcome> {
  const { d, ops, step } = a;
  const started = Date.now();
  const stepRun = ops.begin(step.id);
  const limits = stepTimeouts(step, d.config);
  let forced: string | undefined;
  const check = (): Breach | undefined => {
    const now = Date.now();
    if (forced !== undefined) return { kind: "timeout", detail: forced };
    if (ops.timeExceeded()) return { kind: "budget" };
    if (limits.timeoutMs > 0 && now - started >= limits.timeoutMs) {
      return { kind: "timeout", detail: `step ${step.id} exceeded its ${minutes(limits.timeoutMs)} timeout` };
    }
    const activityAt = d.ports.runtime.activityAt?.bind(d.ports.runtime);
    const sessions = [...stepRun.sessions];
    if (limits.idleMs > 0 && activityAt !== undefined && sessions.length > 0) {
      const last = Math.max(started, ...sessions.map((s) => activityAt(s) ?? 0));
      if (now - last >= limits.idleMs)
        return { kind: "timeout", detail: `step ${step.id} had no agent activity for ${minutes(now - last)}` };
    }
    return undefined;
  };
  return new Promise<StepOutcome>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      off();
      fn();
    };
    const breach = (b: Breach): void => {
      finish(() => {
        const sessions = [...stepRun.sessions];
        ops.cancel(stepRun);
        const stop = abortSessions(d, sessions);
        if (b.kind === "timeout") {
          void stop.then(() => resolve(outcome("timeout", b.detail)));
          return;
        }
        void stop
          .then(() => ops.block("quest time limit reached"))
          .then(() => resolve(outcome("halt")))
          .catch(reject);
      });
    };
    const timer = setInterval(() => {
      const b = check();
      if (b !== undefined) breach(b);
    }, a.tickMs);
    const off = a.guards.add(ops.questId, (reason) => {
      forced = reason;
      breach({ kind: "timeout", detail: reason });
    });
    a.run().then(
      (out) => finish(() => resolve(out)),
      (e: unknown) =>
        finish(() => {
          const mapped = classified(e);
          if (mapped === undefined) reject(e);
          else resolve(mapped);
        }),
    );
  }).finally(() => ops.release(stepRun));
}
