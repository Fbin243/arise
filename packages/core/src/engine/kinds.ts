import { type SignalResult, type StepOutcome, type StepSignal, outcome } from "@arise/sdk";
import { required } from "../required.js";
import type { RunContext, StepKind } from "./context.js";
import { runScriptStep } from "./script-step.js";
import { runWait } from "./wait-step.js";

function stringOf(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

async function runAgentStep(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step, input } = ctx;
  const bot = ops.mustBot(required(step.bot, "bot"));
  const write = bot.access === "worktree-write";
  const base = await ops.render(step.prompt);
  const resumable = write && ops.quest().session_id !== null;
  let prompt = base;
  if (input !== undefined) prompt = resumable ? input.prompt : `${base}\n\n${input.prompt}`;
  const text = await ops.agent(bot.id, prompt, { step });
  if (write) await ops.d.ports.workspace.commitAll(ops.dir(), await ops.render(input?.commit ?? step.commit ?? `quest: ${step.id}`));
  if (await ops.bail()) return outcome("halt");
  if (step.verdict === undefined) return outcome("success", text.slice(0, 2000));
  return new RegExp(step.verdict, "i").test(text) ? outcome("success", `${bot.name ?? bot.id} approved`) : outcome("revise", text);
}

async function runShell(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const cmd = await ops.render(required(stringOf(step.with.run, "") || undefined, `${step.id}.with.run`));
  const r = await ops.d.ports.shell.run(ops.dir(), [{ name: step.id, run: cmd, serial: true }]);
  return outcome(r.ok ? "success" : "fail", r.summary);
}

async function runApproval(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step, entering } = ctx;
  if (entering) {
    const text = await ops.render(stringOf(step.with.text, `${step.id}: approval required`));
    ops.d.life.event(ops.questId, "approval_requested", text);
    await ops.notify({ kind: "info", text, actions: ["approve", "reject"] });
  }
  return outcome("wait", "awaiting approval");
}

async function signalApproval(ctx: RunContext, signal: StepSignal): Promise<SignalResult> {
  switch (signal.kind) {
    case "decide":
      if (signal.choice !== "approve") return { handled: false };
      return { handled: true, status: "success", detail: "approved", event: { kind: "approved", detail: ctx.step.id } };
    case "message":
      if (ctx.step.on.revise === undefined) return { handled: false };
      return { handled: true, status: "revise", detail: signal.text };
  }
}

async function runNotify(ctx: RunContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const text = await ops.render(stringOf(step.with.text, step.id));
  await ops.notify({ kind: "info", text });
  return outcome("success", text);
}

const always = () => true;
const never = () => false;

export const KINDS: Record<string, StepKind> = {
  agent: {
    id: "agent",
    parallelSafe: (step, ops) => ops.bot(step.bot ?? "")?.access === "read-only",
    run: runAgentStep,
  },
  shell: { id: "shell", parallelSafe: never, run: runShell },
  wait: { id: "wait", parallelSafe: never, run: runWait },
  approval: { id: "approval", parallelSafe: never, run: runApproval, signal: signalApproval },
  script: { id: "script", parallelSafe: never, run: runScriptStep },
  notify: { id: "notify", parallelSafe: always, run: runNotify },
};
