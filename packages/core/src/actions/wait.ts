import { type ActionResult, type BusEvent, type StepContext, caps, defineAction, outcome } from "@arise/sdk/plugin";
import { type KernelCap, kernel } from "../engine/kernel-cap.js";
import { matches, renderString } from "../engine/template.js";
import { WaitOptionsSchema, WaitOutputsSchema, type WaitOptions } from "../registry/action-options.js";
import type { EventRef, ReactRule } from "../registry/schemas.js";
import { recordOf } from "../script/protocol.js";

type Ctx = StepContext<WaitOptions>;

function list(v: EventRef | EventRef[] | undefined): EventRef[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function hit(ref: EventRef, event: BusEvent): boolean {
  return event.name === ref.event && matches(event.payload, recordOf(ref.match));
}

export function waitEventNames(options: WaitOptions): string[] {
  const names = [...list(options.until), ...list(options.failOn), ...options.react].map((r) => r.event);
  return [...new Set(names)];
}

async function runReaction(ctx: Ctx, rule: ReactRule, event: BusEvent): Promise<ActionResult> {
  const k = ctx.use(kernel);
  const human = ctx.use(caps.human);
  const repo = ctx.use(caps.repo);
  if (!(await k.loops.bump(k.loops.maxFixLoops(), "fix loop limit exceeded"))) return outcome("halt");
  if (await human.bail()) return outcome("halt");
  const prompt = renderString(rule.prompt, k.eventVars(event.payload));
  await ctx.use(caps.agents).run({ agent: rule.agent, prompt });
  if (await human.bail()) return outcome("halt");
  await repo.commit(rule.commit ?? `quest: ${rule.agent} fix`);
  if (rule.push && !(await repo.rebaseAndPush())) return outcome("halt");
  return outcome("wait", `${rule.agent} handled ${event.name}`);
}

function reactionFor(options: WaitOptions, events: BusEvent[], handled: Set<string>): { rule: ReactRule; event: BusEvent } | undefined {
  for (const event of events) {
    if (handled.has(event.id)) continue;
    const rule = options.react.find((r) => hit(r, event));
    if (rule !== undefined) return { rule, event };
  }
  return undefined;
}

async function evaluate(ctx: Ctx, k: KernelCap, since: number): Promise<ActionResult> {
  const names = waitEventNames(ctx.with);
  const handled = new Set(k.waiting.handled());
  for (;;) {
    if (k.finished()) return outcome("halt");
    const events = ctx.use(caps.events).since(names, 0);
    const fresh = events.filter((e) => e.createdAt >= since);
    const fail = fresh.find((e) => list(ctx.with.failOn).some((r) => hit(r, e)));
    if (fail !== undefined) return outcome("fail", fail.name);
    const reaction = reactionFor(ctx.with, events, handled);
    if (reaction !== undefined) {
      handled.add(reaction.event.id);
      k.waiting.setHandled([...handled]);
      const out = await runReaction(ctx, reaction.rule, reaction.event);
      if (out.kind !== "wait") return out;
      continue;
    }
    const done = fresh.find((e) => list(ctx.with.until).some((r) => hit(r, e)));
    if (done !== undefined) return outcome("success", done.name, { event: done.name, payload: done.payload });
    return outcome("wait", `waiting for ${names.join(", ")}`);
  }
}

async function pollEntering(ctx: Ctx, k: KernelCap): Promise<void> {
  const { poll } = ctx.with;
  if (poll === undefined) return;
  k.polls.ensure({ every: poll.every, probe: poll.probe, with: poll.with });
  if (!ctx.entering) return;
  try {
    await k.polls.probe(poll.probe, recordOf(poll.with));
  } catch (e) {
    ctx.use(caps.events).record("poll_error", e instanceof Error ? e.message : String(e));
  }
}

export const waitAction = defineAction({
  id: "wait",
  options: WaitOptionsSchema,
  outputs: WaitOutputsSchema,
  requires: [caps.events, caps.human, caps.agents, caps.repo, kernel],
  async run(ctx) {
    const k = ctx.use(kernel);
    if (k.finished()) return outcome("halt");
    if (ctx.entering || k.waiting.since() === undefined) k.waiting.setSince(Date.now());
    const since = k.waiting.since() ?? 0;
    await pollEntering(ctx, k);
    const result = await evaluate(ctx, k, since);
    if (result.kind !== "wait") k.polls.drop();
    return result;
  },
});
