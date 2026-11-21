import { type ActionResult, type StepContext, type OutcomeKind, caps, defineAction, outcome } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { kernel } from "../engine/kernel-cap.js";
import { classifyStepError } from "../recovery/classify.js";
import { ScriptOptionsSchema, ScriptOutputsSchema, type ScriptOptions } from "../registry/action-options.js";
import { durationMs } from "../registry/schemas/common.js";
import { DEFAULT_TIMEOUT_SEC, eventsOf, recordOf } from "../script/protocol.js";

type Ctx = StepContext<ScriptOptions>;
type ScriptKind = "success" | "fail" | "revise" | "wait" | "retry";

const KINDS = new Set<string>(["success", "fail", "revise", "wait", "retry"]);
const ALIASES = new Map([["changes", "revise"]]);

function isScriptKind(kind: string): kind is ScriptKind {
  return KINDS.has(kind);
}

function applyFacts(ctx: Ctx, facts: Record<string, unknown>): void {
  const api = ctx.use(caps.facts);
  for (const [key, value] of Object.entries(facts)) {
    if (value === null) api.remove(key);
    else api.set(key, value);
  }
}

function emitEvents(ctx: Ctx, raw: unknown): string[] {
  const problems: string[] = [];
  const events = ctx.use(caps.events);
  for (const ev of eventsOf(raw)) {
    try {
      events.emit(ev.name, ev.payload, ev.key === undefined ? {} : { key: ev.key });
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  return problems;
}

async function fromJson(ctx: Ctx, value: Record<string, unknown>): Promise<ActionResult> {
  const raw = typeof value["outcome"] === "string" ? value["outcome"] : "success";
  const kind = ALIASES.get(raw) ?? raw;
  if (!isScriptKind(kind)) return outcome("fail", `script returned unknown outcome "${raw}" (use success, fail, revise, wait or retry)`);
  applyFacts(ctx, recordOf(value["facts"]));
  if (typeof value["repo"] === "string" && value["repo"].trim() !== "") {
    try {
      await ctx.use(kernel).switchRepo(value["repo"].trim());
    } catch (e) {
      return outcome("fail", `cannot switch repository: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const problems = emitEvents(ctx, value["events"]);
  if (typeof value["notify"] === "string" && value["notify"].trim() !== "")
    await ctx.use(caps.channels).send({ kind: "info", text: value["notify"] });
  const detail = typeof value["detail"] === "string" ? value["detail"] : "";
  const note = problems.length === 0 ? "" : `\nevents rejected: ${problems.join("; ")}`;
  const outputs = recordOf(value["outputs"]);
  return Object.keys(outputs).length === 0 ? outcome(kind, `${detail}${note}`) : outcome(kind, `${detail}${note}`, outputs);
}

function failedOutcome(out: Extract<ScriptOutput, { kind: "failed" }>): ActionResult {
  if (out.timedOut === true) return outcome("timeout", out.detail);
  if (out.transient === true) return outcome("retry", out.detail);
  const cls = classifyStepError(out.detail).kind;
  if (cls === "transient") return outcome("retry", out.detail);
  if (cls === "quota") return outcome("pause", out.detail);
  return outcome("fail", out.detail);
}

async function toOutcome(ctx: Ctx, out: ScriptOutput): Promise<ActionResult> {
  switch (out.kind) {
    case "silent":
      return outcome("success", "");
    case "text":
      return outcome("success", out.text);
    case "failed":
      return failedOutcome(out);
    case "json":
      return await fromJson(ctx, out.value);
  }
}

async function runShell(ctx: Ctx, command: string): Promise<ActionResult> {
  const r = await ctx.use(caps.shell).run([{ name: ctx.step.id, run: command, serial: true }]);
  return outcome(r.ok ? "success" : "fail", r.summary, { summary: r.summary });
}

function timeoutOf(ctx: Ctx): number {
  const { timeout } = ctx.with;
  if (timeout !== undefined) return (durationMs(timeout) ?? 0) / 1000;
  const minutes = ctx.step.timeoutMin;
  return minutes !== undefined && minutes > 0 ? minutes * 60 : DEFAULT_TIMEOUT_SEC;
}

async function runFile(ctx: Ctx, file: string): Promise<ActionResult> {
  const k = ctx.use(kernel);
  const { quest } = ctx;
  const cwd = quest.workdir ?? quest.repoPath ?? process.cwd();
  const out = await ctx.use(caps.scripts).run({
    run: file,
    args: ctx.with.args,
    env: recordOfStrings(ctx.with.env),
    timeoutSec: timeoutOf(ctx),
    cwd,
    input: {
      quest: {
        ...k.questFields(),
        id: quest.id,
        title: quest.title,
        prompt: quest.prompt,
        ref: quest.ref,
        plan: ctx.facts.get("plan.text") ?? null,
      },
      step: { id: ctx.step.id },
      dir: cwd,
      facts: ctx.facts.all(),
      entering: ctx.entering,
      input: ctx.input ?? null,
    },
  });
  const result = await toOutcome(ctx, out);
  const kind: OutcomeKind = result.kind;
  if (kind === "wait") k.watches.ensure({ every: ctx.with.every ?? "60s", with: {} });
  else if (kind !== "retry" || ctx.entering) k.watches.drop();
  return result;
}

function recordOfStrings(v: unknown): Record<string, string> {
  if (Array.isArray(v)) return Object.fromEntries(v.map((name) => [String(name), `\${${String(name)}}`]));
  return Object.fromEntries(Object.entries(recordOf(v)).map(([k, x]) => [k, String(x)]));
}

export const scriptAction = defineAction({
  id: "script",
  options: ScriptOptionsSchema,
  outputs: ScriptOutputsSchema,
  requires: [caps.scripts, caps.shell, caps.events, caps.channels, caps.facts, kernel],
  async run(ctx) {
    const { shell, run } = ctx.with;
    if (shell !== undefined && shell.trim() !== "") return await runShell(ctx, shell);
    return await runFile(ctx, run ?? "");
  },
});
