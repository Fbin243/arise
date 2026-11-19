import { type StepOutcome, type BusEvent, outcome } from "@arise/sdk";
import type { EventRef, ReactRule, Step } from "../registry/schemas.js";
import type { QuestOps, RunContext } from "./context.js";
import { runProbe } from "./probes.js";
import { matches, renderDeep, type Vars } from "./template.js";

function list(v: EventRef | EventRef[] | undefined): EventRef[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function numberOf(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function idsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function hit(ref: EventRef, vars: Vars, event: BusEvent): boolean {
  return event.name === ref.event && matches(event.payload, recordOf(renderDeep(ref.match, vars)));
}

export function waitEventNames(step: Step): string[] {
  const names = [...list(step.until), ...list(step.failOn), ...step.react].map((r) => r.event);
  return [...new Set(names)];
}

async function pollOnce(ops: QuestOps, step: Step, vars: Vars): Promise<void> {
  if (step.poll === undefined) return;
  const options = recordOf(renderDeep(step.poll.with, vars));
  const q = ops.quest();
  await runProbe({ kinds: ops.d.kinds, store: ops.d.store, bus: ops.d.bus, ports: ops.d.ports, env: ops.d.env }, step.poll.probe, options, {
    questId: ops.questId,
    repoPath: ops.repoPath(),
    source: `wait:${q.id}:${step.id}`,
  });
}

async function runReaction(ops: QuestOps, step: Step, rule: ReactRule, event: BusEvent): Promise<StepOutcome> {
  if (!(await ops.bumpLoop(ops.limits().maxFixLoops, "fix loop limit exceeded"))) return outcome("halt");
  if (await ops.bail()) return outcome("halt");
  const prompt = await ops.render(rule.prompt, ops.eventVars(event.payload));
  await ops.agent(rule.bot, prompt, { owner: step.id });
  if (await ops.bail()) return outcome("halt");
  await ops.d.ports.workspace.commitAll(ops.dir(), await ops.render(rule.commit ?? `quest: ${rule.bot} fix`));
  if (rule.push && !(await ops.rebaseAndPush())) return outcome("halt");
  return outcome("wait", `${rule.bot} handled ${event.name}`);
}

export async function runWait(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step, entering } = ctx;
  const { store, polls } = ops.d;
  const q = ops.quest();
  if (q.completed || q.terminated) return outcome("halt");
  const sinceKey = `wait.${step.id}.since`;
  const handledKey = `wait.${step.id}.handled`;
  if (entering || typeof store.fact(q.id, sinceKey) !== "number") {
    store.setFact(q.id, sinceKey, Date.now());
  }
  const since = numberOf(store.fact(q.id, sinceKey));
  const baseVars = ops.vars();
  if (step.poll !== undefined) {
    polls.ensure({ questId: q.id, stepId: step.id, every: step.poll.every, probe: step.poll.probe, with: step.poll.with });
    if (entering) {
      try {
        await pollOnce(ops, step, baseVars);
      } catch (e) {
        ops.d.life.event(q.id, "poll_error", e instanceof Error ? e.message : String(e));
      }
    }
  }
  const result = await evaluate(ops, step, since, handledKey);
  if (result.kind !== "wait") polls.drop(q.id, step.id);
  return result;
}

async function evaluate(ops: QuestOps, step: Step, since: number, handledKey: string): Promise<StepOutcome> {
  const { store } = ops.d;
  const id = ops.questId;
  const names = waitEventNames(step);
  const handled = new Set(idsOf(store.fact(id, handledKey)));
  for (;;) {
    const q = ops.quest();
    if (q.completed || q.terminated) return outcome("halt");
    const events = store.busEvents(names, 0);
    const vars = ops.vars();
    const fresh = events.filter((e) => e.createdAt >= since);
    const fail = fresh.find((e) => list(step.failOn).some((r) => hit(r, vars, e)));
    if (fail !== undefined) return outcome("fail", fail.name);
    const reaction = reactionFor(step, events, handled, vars);
    if (reaction !== undefined) {
      handled.add(reaction.event.id);
      store.setFact(id, handledKey, [...handled]);
      const out = await runReaction(ops, step, reaction.rule, reaction.event);
      if (out.kind !== "wait") return out;
      continue;
    }
    const done = fresh.find((e) => list(step.until).some((r) => hit(r, vars, e)));
    if (done !== undefined) return outcome("success", done.name);
    return outcome("wait", `waiting for ${names.join(", ")}`);
  }
}

function reactionFor(step: Step, events: BusEvent[], handled: Set<string>, vars: Vars): { rule: ReactRule; event: BusEvent } | undefined {
  for (const event of events) {
    if (handled.has(event.id)) continue;
    const rule = step.react.find((r) => hit(r, vars, event));
    if (rule !== undefined) return { rule, event };
  }
  return undefined;
}
