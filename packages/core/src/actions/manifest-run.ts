import { type ActionResult, type StepContext, caps, outcome } from "@arise/sdk/plugin";
import { SCRIPT_OUTCOMES_V2, type ScriptOutput } from "@arise/sdk/protocol";
import { type KernelCap, kernel } from "../exec/kernel-cap.js";
import { durationMs } from "../registry/schemas/common.js";
import { cwdOf, stepEnvelope } from "../script/envelope.js";
import { applyScriptResult, failedOutcome } from "../script/result.js";

export interface ManifestScript {
  run: string;
  args: string[];
  env: Record<string, string>;
  timeoutSec: number;
}

const DEFAULT_EVERY = "60s";

function everyOf(value: Record<string, unknown>): string {
  return typeof value["every"] === "string" ? value["every"] : DEFAULT_EVERY;
}

function waitProblem(value: Record<string, unknown>, k: KernelCap | undefined): string | undefined {
  if (value["outcome"] !== "wait") return undefined;
  if (k === undefined) return "script returned outcome wait (requires kernel) but the action does not declare the capability";
  if (durationMs(everyOf(value)) === null)
    return `script returned wait with an invalid every "${everyOf(value)}" (use a duration such as 30s)`;
  return undefined;
}

async function fromJson(ctx: StepContext, value: Record<string, unknown>, granted: ReadonlySet<string>, k: KernelCap | undefined) {
  const problem = waitProblem(value, k);
  if (problem !== undefined) return outcome("fail", problem);
  return await applyScriptResult(ctx, value, { kinds: SCRIPT_OUTCOMES_V2, granted });
}

function settleWatch(ctx: StepContext, k: KernelCap | undefined, out: ScriptOutput, result: ActionResult): void {
  if (k === undefined) return;
  if (result.kind === "wait") k.watches.ensure({ every: out.kind === "json" ? everyOf(out.value) : DEFAULT_EVERY, with: {} });
  else if (result.kind !== "retry" || ctx.entering) k.watches.drop();
}

function withOutputs(result: ActionResult): ActionResult {
  return result.kind === "success" && result.outputs === undefined ? outcome("success", result.detail, {}) : result;
}

async function resolve(ctx: StepContext, out: ScriptOutput, granted: ReadonlySet<string>, k: KernelCap | undefined) {
  switch (out.kind) {
    case "silent":
      return outcome("success", "", {});
    case "text":
      return outcome("success", out.text, {});
    case "failed":
      return failedOutcome(out);
    case "json":
      return withOutputs(await fromJson(ctx, out.value, granted, k));
  }
}

export async function runManifestV2(ctx: StepContext, script: ManifestScript, granted: ReadonlySet<string>): Promise<ActionResult> {
  const k = granted.has(kernel.id) ? ctx.use(kernel) : undefined;
  const out = await ctx.use(caps.scripts).run({
    ...script,
    cwd: cwdOf(ctx),
    protocol: 2,
    input: stepEnvelope(ctx, k?.questFields() ?? {}),
  });
  const result = await resolve(ctx, out, granted, k);
  settleWatch(ctx, k, out, result);
  return result;
}
