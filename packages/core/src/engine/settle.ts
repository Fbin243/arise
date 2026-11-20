import type { StepInput, StepOutcome } from "@arise/sdk";
import { type PauseInfo, backoffMs, isManualPause, retryPolicy } from "../recovery/policy.js";
import type { PipelineDef, Step } from "../registry/schemas.js";
import type { EngineDeps, QuestOps } from "./context.js";
import { dependentsOf } from "./graph.js";

export type Inputs = Map<string, StepInput>;

function seconds(ms: number): string {
  return `${String(Math.round(ms / 1000))}s`;
}

async function onRetry(d: EngineDeps, ops: QuestOps, step: Step, out: StepOutcome, entering: boolean): Promise<boolean> {
  const id = ops.questId;
  const policy = retryPolicy(step, d.config);
  const n = d.store.stepState.counter(id, step.id, "retry") + 1;
  if (n > policy.max) {
    const note = `${out.detail} (gave up after ${String(policy.max)} retries)`;
    d.store.steps.set(id, step.id, "fail", note.slice(0, 4000));
    await ops.block(`${step.id}: transient error persisted, gave up after ${String(policy.max)} retries: ${out.detail.slice(0, 400)}`);
    return false;
  }
  d.store.stepState.setCounter(id, step.id, "retry", n);
  if (!entering) {
    d.life.event(
      id,
      "retry",
      `${step.id}: transient error while waiting (${String(n)}/${String(policy.max)}): ${out.detail.slice(0, 300)}`,
    );
    d.store.steps.set(id, step.id, "wait", `retrying: ${out.detail}`.slice(0, 4000));
    return false;
  }
  const delay = backoffMs(policy, n, d.random);
  const pause: PauseInfo = { reason: "retry", step: step.id, detail: out.detail.slice(0, 500), until: Date.now() + delay, at: Date.now() };
  d.store.steps.set(id, step.id, "pending", `retry ${String(n)}/${String(policy.max)} in ${seconds(delay)}: ${out.detail}`.slice(0, 4000));
  d.store.stepState.setPause(id, pause);
  d.life.event(
    id,
    "retry",
    `${step.id}: transient error, retry ${String(n)}/${String(policy.max)} in ${seconds(delay)}: ${out.detail.slice(0, 300)}`,
  );
  return false;
}

async function onPause(d: EngineDeps, ops: QuestOps, step: Step, out: StepOutcome): Promise<boolean> {
  const id = ops.questId;
  const n = d.store.stepState.counter(id, step.id, "quota") + 1;
  const { quotaCooldownMin, maxQuotaPauses } = d.config.recovery;
  if (n > maxQuotaPauses) {
    d.store.steps.set(id, step.id, "fail", out.detail.slice(0, 4000));
    await ops.block(`${step.id}: quota or credit error persists after ${String(maxQuotaPauses)} pauses: ${out.detail.slice(0, 400)}`);
    return false;
  }
  d.store.stepState.setCounter(id, step.id, "quota", n);
  const until = quotaCooldownMin > 0 ? Date.now() + quotaCooldownMin * 60_000 : null;
  const pause: PauseInfo = { reason: "quota", step: step.id, detail: out.detail.slice(0, 500), until, at: Date.now() };
  d.store.steps.set(id, step.id, "pending", `paused (quota): ${out.detail}`.slice(0, 4000));
  d.store.stepState.setPause(id, pause);
  d.life.pauseClock(id);
  const when = until === null ? "until you resume it" : `until ${new Date(until).toISOString()}`;
  d.life.event(id, "paused", `${step.id}: quota, credit or auth error; paused ${when}: ${out.detail.slice(0, 300)}`);
  await ops.notify({
    kind: "info",
    text: `Quest paused (quota): ${step.id}: ${out.detail.slice(0, 300)}. Paused ${when}.`,
    actions: ["retry", "stop"],
  });
  return false;
}

export async function settle(
  d: EngineDeps,
  ops: QuestOps,
  def: PipelineDef,
  step: Step,
  out: StepOutcome,
  inputs: Inputs,
  entering = true,
): Promise<boolean> {
  const { store, life } = d;
  const id = ops.questId;
  const detail = out.detail.slice(0, 4000);
  if (out.kind === "timeout" && isManualPause(store.stepState.pause(id))) {
    d.polls.drop(id, step.id);
    store.steps.set(id, step.id, "pending", "paused by hand");
    return false;
  }
  switch (out.kind) {
    case "success":
      store.steps.set(id, step.id, "success", detail);
      store.stepState.clearCounters(id, step.id);
      if (step.emit) life.event(id, step.emit, detail);
      return true;
    case "wait":
      store.steps.set(id, step.id, "wait", detail);
      store.stepState.setCounter(id, step.id, "retry", 0);
      return false;
    case "halt":
      store.steps.set(id, step.id, "halted", detail);
      return false;
    case "retry":
      return onRetry(d, ops, step, out, entering);
    case "pause":
      return onPause(d, ops, step, out);
    case "fail":
    case "changes":
    case "timeout": {
      store.steps.set(id, step.id, out.kind, detail);
      if (out.kind === "timeout") {
        d.polls.drop(id, step.id);
        life.event(id, "timeout", `${step.id}: ${detail.slice(0, 300)}`);
      }
      const rule = step.on[out.kind];
      if (!rule) {
        const label = out.kind === "timeout" ? "timed out" : out.kind;
        await ops.block(`${step.id} ${label}: ${detail.slice(0, 500)}`);
        return false;
      }
      const own = rule.maxLoops !== undefined;
      const ok = await ops.bumpLoop(
        rule.maxLoops ?? ops.limits().maxFixLoops,
        rule.exhausted ?? `${step.id} loop limit exceeded`,
        own ? { step: step.id, outcome: out.kind } : undefined,
      );
      if (!ok) return false;
      for (const sid of dependentsOf(def, rule.goto)) store.steps.set(id, sid, "pending");
      const prompt = await ops.render(rule.prompt, { detail: out.detail });
      inputs.set(rule.goto, rule.commit === undefined ? { prompt } : { prompt, commit: rule.commit });
      return true;
    }
  }
}
