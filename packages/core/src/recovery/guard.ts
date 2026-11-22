import { outcome } from "@arise/sdk/plugin";
import type { StepResult } from "../fsm/types.js";
import type { EngineDeps } from "../exec/deps.js";
import { block } from "../exec/human.js";
import { timeExceeded } from "../exec/limits.js";
import type { Step } from "../registry/schemas/pipeline.js";
import { abortSession, runtimeScope, sessionActivityAt } from "../runtime/sessions.js";
import { toStepError } from "./classify.js";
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

function minutes(ms: number): string {
  const m = ms / 60000;
  return m >= 1 ? `${String(Math.round(m * 10) / 10)}m` : `${String(Math.round(ms / 1000))}s`;
}

type Breach = { kind: "timeout"; detail: string } | { kind: "budget" };

async function abortSessions(d: EngineDeps, ids: string[]): Promise<void> {
  const scope = runtimeScope(d);
  const aborts = Promise.allSettled(ids.map((id) => abortSession(scope, id)));
  await Promise.race([aborts, new Promise((r) => setTimeout(r, ABORT_WAIT_MS))]);
}

function failed(e: unknown): StepResult {
  return { kind: "error", error: toStepError(e) };
}

export interface GuardArgs {
  d: EngineDeps;
  questId: string;
  step: Step;
  guards: GuardSet;
  tickMs: number;
  budget?: boolean;
  run: () => Promise<StepResult>;
}

export function guardedRun(a: GuardArgs): Promise<StepResult> {
  const { d, questId, step } = a;
  const started = Date.now();
  const stepRun = d.runs.begin(questId, step.id);
  const limits = stepTimeouts(step, d.config);
  let forced: string | undefined;
  const check = (): Breach | undefined => {
    const now = Date.now();
    if (forced !== undefined) return { kind: "timeout", detail: forced };
    if (a.budget !== false && timeExceeded(d, questId)) return { kind: "budget" };
    if (limits.timeoutMs > 0 && now - started >= limits.timeoutMs) {
      return { kind: "timeout", detail: `step ${step.id} exceeded its ${minutes(limits.timeoutMs)} timeout` };
    }
    const sessions = [...stepRun.sessions];
    if (limits.idleMs > 0 && sessions.length > 0) {
      const scope = runtimeScope(d);
      const last = Math.max(started, ...sessions.map((s) => sessionActivityAt(scope, s) ?? 0));
      if (now - last >= limits.idleMs)
        return { kind: "timeout", detail: `step ${step.id} had no agent activity for ${minutes(now - last)}` };
    }
    return undefined;
  };
  return new Promise<StepResult>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      off();
      fn();
    };
    const breach = (b: Breach): void => {
      finish(() => {
        const sessions = [...stepRun.sessions];
        d.runs.cancel(stepRun);
        const stop = abortSessions(d, sessions);
        if (b.kind === "timeout") {
          void stop.then(() => resolve(outcome("timeout", b.detail)));
          return;
        }
        void stop
          .then(() => block(d, questId, "quest time limit reached"))
          .then(() => resolve(outcome("halt")))
          .catch(reject);
      });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      timer = setTimeout(() => {
        const b = check();
        if (b !== undefined) {
          breach(b);
          return;
        }
        if (!settled) arm();
      }, a.tickMs);
    };
    arm();
    const off = a.guards.add(questId, (reason) => {
      forced = reason;
      breach({ kind: "timeout", detail: reason });
    });
    a.run().then(
      (out) => finish(() => resolve(out)),
      (e: unknown) => finish(() => resolve(failed(e))),
    );
  }).finally(() => d.runs.release(questId, stepRun));
}
