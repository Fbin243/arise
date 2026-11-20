import { type StepOutcome, outcome } from "@arise/sdk";
import { classifyStepError } from "../recovery/classify.js";
import { DEFAULT_TIMEOUT_SEC, type ScriptOutput, eventsOf, recordOf, runScript } from "../script/protocol.js";
import type { RunContext } from "./context.js";
import { renderDeep } from "./template.js";

const OUTCOMES = new Set(["success", "fail", "revise", "wait", "retry"]);
const ALIASES = new Map([["changes", "revise"]]);

function applyFacts(ctx: RunContext, facts: Record<string, unknown>): void {
  const { store } = ctx.ops.d;
  for (const [key, value] of Object.entries(facts)) {
    if (value === null) store.facts.remove(ctx.ops.questId, key);
    else store.facts.set(ctx.ops.questId, key, value);
  }
}

function emitEvents(ctx: RunContext, raw: unknown): string[] {
  const problems: string[] = [];
  for (const ev of eventsOf(raw)) {
    try {
      ctx.ops.emit(ev.name, ev.payload, ev.key === undefined ? {} : { key: ev.key }, `script:${ctx.step.id}`);
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  return problems;
}

async function fromJson(ctx: RunContext, value: Record<string, unknown>): Promise<StepOutcome> {
  const raw = typeof value.outcome === "string" ? value.outcome : "success";
  const kind = ALIASES.get(raw) ?? raw;
  if (!OUTCOMES.has(kind)) return outcome("fail", `script returned unknown outcome "${raw}" (use success, fail, revise, wait or retry)`);
  applyFacts(ctx, recordOf(value.facts));
  if (typeof value.repo === "string" && value.repo.trim() !== "") {
    try {
      await ctx.ops.useRepo(value.repo.trim());
    } catch (e) {
      return outcome("fail", `cannot switch repository: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const problems = emitEvents(ctx, value.events);
  if (typeof value.notify === "string" && value.notify.trim() !== "") await ctx.ops.notify({ kind: "info", text: value.notify });
  const detail = typeof value.detail === "string" ? value.detail : "";
  const note = problems.length === 0 ? "" : `\nevents rejected: ${problems.join("; ")}`;
  return outcome(kind as "success" | "fail" | "revise" | "wait" | "retry", `${detail}${note}`);
}

function failedOutcome(out: Extract<ScriptOutput, { kind: "failed" }>): StepOutcome {
  if (out.timedOut === true) return outcome("timeout", out.detail);
  if (out.transient === true) return outcome("retry", out.detail);
  const cls = classifyStepError(out.detail).kind;
  if (cls === "transient") return outcome("retry", out.detail);
  if (cls === "quota") return outcome("pause", out.detail);
  return outcome("fail", out.detail);
}

async function toOutcome(ctx: RunContext, out: ScriptOutput): Promise<StepOutcome> {
  switch (out.kind) {
    case "silent":
      return outcome("success", "");
    case "text":
      return outcome("success", out.text);
    case "failed":
      return failedOutcome(out);
    case "json":
      return fromJson(ctx, out.value);
  }
}

export async function runScriptStep(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const { d } = ops;
  const q = ops.quest();
  const vars = ops.vars();
  const run = step.run ?? "";
  const args = await Promise.all(step.args.map((a) => ops.render(a)));
  const env = renderDeep(step.env, vars) as Record<string, string>;
  const dir = q.worktree ?? ops.repoPath();
  const timeoutSec = step.timeoutSec ?? (step.timeoutMin !== undefined && step.timeoutMin > 0 ? step.timeoutMin * 60 : DEFAULT_TIMEOUT_SEC);
  const out = await runScript(
    d.ports.script,
    { run, args, env, timeoutSec },
    {
      kind: "step",
      dirs: ops.scriptDirs(),
      cwd: dir,
      home: d.home,
      key: d.env,
      extraEnv: { ARISE_QUEST_ID: q.id, ARISE_STEP_ID: step.id },
      signal: ops.runOf(step.id).ctl.signal,
    },
    {
      quest: { id: q.id, title: q.title, prompt: q.prompt, branch: q.branch, plan: d.store.facts.get(q.id, "plan.text") ?? null },
      step: { id: step.id },
      dir,
      facts: d.store.facts.all(q.id),
      entering: ctx.entering,
      input: ctx.input ?? null,
    },
  );
  const result = await toOutcome(ctx, out);
  if (result.kind === "wait") d.polls.ensure({ questId: q.id, stepId: step.id, every: step.every ?? "60s", with: {} });
  else if (result.kind !== "retry" || ctx.entering) d.polls.drop(q.id, step.id);
  return result;
}
