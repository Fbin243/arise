import { type ActionResult, type StepContext, type OutcomeKind, caps, defineAction, outcome } from "@arise/sdk/plugin";
import { SCRIPT_OUTCOMES_V2, type ScriptOutput } from "@arise/sdk/protocol";
import { type KernelCap, kernel } from "../exec/kernel-cap.js";
import { ScriptOptionsSchema, ScriptOutputsSchema, type ScriptOptions } from "../registry/action-options.js";
import { durationMs } from "../registry/schemas/common.js";
import { DEFAULT_TIMEOUT_SEC, recordOf } from "../script/protocol.js";
import { cwdOf, stepEnvelope } from "../script/envelope.js";
import { applyScriptResult, failedOutcome } from "../script/result.js";

type Ctx = StepContext<ScriptOptions>;
const V1_KINDS: readonly OutcomeKind[] = ["success", "fail", "revise", "wait", "retry"];

function fromJson(ctx: Ctx, value: Record<string, unknown>): Promise<ActionResult> {
  return applyScriptResult(ctx, value, { kinds: ctx.with.protocol === 2 ? SCRIPT_OUTCOMES_V2 : V1_KINDS });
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

function legacyInput(ctx: Ctx, k: KernelCap, cwd: string): Record<string, unknown> {
  const { quest } = ctx;
  return {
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
  };
}

async function runFile(ctx: Ctx, file: string): Promise<ActionResult> {
  const k = ctx.use(kernel);
  const cwd = cwdOf(ctx);
  const v2 = ctx.with.protocol === 2;
  const out = await ctx.use(caps.scripts).run({
    run: file,
    args: ctx.with.args,
    env: recordOfStrings(ctx.with.env),
    timeoutSec: timeoutOf(ctx),
    cwd,
    ...(v2 ? { protocol: 2 as const } : {}),
    input: v2 ? stepEnvelope(ctx, k.questFields()) : legacyInput(ctx, k, cwd),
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
