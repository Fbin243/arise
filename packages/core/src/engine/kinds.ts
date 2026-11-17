import { z } from "zod";
import { decideMerge } from "../merge-policy.js";
import type { StepKindId } from "../registry/schemas.js";
import { required } from "../required.js";
import { type StepContext, type StepKind, type StepOutcome, outcome } from "./context.js";
import { planKind } from "./plan-step.js";

const CommandsSchema = z.array(z.object({ name: z.string(), run: z.string(), serial: z.boolean().default(false) }));

function stringOf(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

function stringsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

async function runAgentStep(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step, input } = ctx;
  const bot = ops.mustBot(required(step.bot, "bot"));
  const write = bot.access === "worktree-write";
  const base = await ops.render(step.prompt);
  const resumable = write && ops.quest().session_id !== null;
  let prompt = base;
  if (input !== undefined) prompt = resumable ? input.prompt : `${base}\n\n${input.prompt}`;
  const text = await ops.agent(bot.id, prompt);
  if (write) await ops.d.ports.workspace.commitAll(ops.dir(), await ops.render(input?.commit ?? step.commit ?? `quest: ${step.id}`));
  if (await ops.bail()) return outcome("halt");
  if (step.verdict === undefined) return outcome("success", text.slice(0, 2000));
  return new RegExp(step.verdict, "i").test(text) ? outcome("success", `${bot.name ?? bot.id} approved`) : outcome("changes", text);
}

async function runVerify(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const commands = step.with.commands === undefined ? ops.d.config.verify.commands : CommandsSchema.parse(step.with.commands);
  const r = await ops.d.ports.verify.run(ops.dir(), commands);
  ops.d.life.recordVerify(ops.questId, r.ok, r.summary);
  return outcome(r.ok ? "success" : "fail", r.summary);
}

async function runShell(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const cmd = await ops.render(required(stringOf(step.with.run, "") || undefined, `${step.id}.with.run`));
  const r = await ops.d.ports.verify.run(ops.dir(), [{ name: step.id, run: cmd, serial: true }]);
  return outcome(r.ok ? "success" : "fail", r.summary);
}

async function runOpenPr(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const { store, life, ports, config } = ops.d;
  const id = ops.questId;
  if (!(await ops.rebaseAndPush())) return outcome("halt");
  life.markPushed(id);
  const branch = required(ops.quest().branch, "branch");
  const ahead = await ports.workspace.commitsAhead(ops.dir(), config.merge.baseBranch);
  if (ahead === 0) {
    await ops.block(`no changes produced on ${branch}; reply with guidance or /retry`);
    return outcome("halt");
  }
  const existing = store.pr(id);
  if (existing) return outcome("success", existing.url);
  const q = ops.quest();
  const plan = q.plan_text ?? q.prompt;
  const pr = await ports.vcs.openPr({
    repoPath: ops.repoPath(),
    branch,
    base: config.merge.baseBranch,
    title: q.title,
    body: `Quest ${id}\n\n${plan.slice(0, 60000)}`,
  });
  const sha = await ports.workspace.headSha(ops.dir());
  await ports.vcs.setCheck(ops.repoPath(), sha, stringOf(step.with.check, "arise/review"), "success", "review approved");
  life.recordPr(id, {
    number: pr.number,
    url: pr.url,
    draft: false,
    ciState: "pending",
    changesRequested: false,
    conflict: false,
    approved: true,
    reviewPending: false,
    headSha: sha,
    merged: false,
    files: [],
  });
  await ports.notifier.notify({ questId: id, kind: "pr_opened", text: pr.url });
  return outcome("success", pr.url);
}

async function runFixer(ctx: StepContext, target: string, body: string): Promise<StepOutcome> {
  const { ops } = ctx;
  if (!(await ops.bumpLoop(ops.d.config.limits.maxFixLoops, "fix loop limit exceeded"))) return outcome("halt");
  if (await ops.bail()) return outcome("halt");
  await ops.agent(target, body);
  if (await ops.bail()) return outcome("halt");
  await ops.d.ports.workspace.commitAll(ops.dir(), `quest: ${target} fix`);
  if (!(await ops.rebaseAndPush())) return outcome("halt");
  return outcome("wait", `${target} pushed a fix`);
}

async function runWait(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const { store, life, ports, config } = ops.d;
  const id = ops.questId;
  const pr = store.pr(id);
  if (!pr) {
    await ops.block(`${step.id}: no pull request to wait on`);
    return outcome("halt");
  }
  const q = ops.quest();
  if (q.merged || q.terminated) return outcome("halt");
  for (const target of stringsOf(step.with.fixers)) {
    const body = life.drainMessages(id, target);
    if (body) return runFixer(ctx, target, body);
  }
  const snap = await ports.vcs.getPr(ops.repoPath(), pr.number);
  life.recordPr(id, snap);
  ops.snapshot = snap;
  if (snap.merged) return outcome("halt", "merged");
  const green = snap.ciState === "success" || (snap.ciState === "none" && config.merge.ciOptional);
  return green ? outcome("success", snap.ciState) : outcome("wait", snap.ciState);
}

async function runMerge(ctx: StepContext): Promise<StepOutcome> {
  const { ops } = ctx;
  const { store, life, ports, config } = ops.d;
  const id = ops.questId;
  const pr = store.mustPr(id);
  const lastVerify = store.db
    .prepare("SELECT ok FROM verify_runs WHERE quest_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get(id) as { ok: number } | undefined;
  const snap = ops.snapshot ?? (await ports.vcs.getPr(ops.repoPath(), pr.number));
  const decision = decideMerge(
    { ciGreen: true, reviewApproved: Boolean(pr.approved), verifyPassed: Boolean(lastVerify?.ok), changedFiles: snap.files },
    config.merge,
  );
  if (!decision.allow) {
    const text = decision.reasons.join("; ");
    life.needsHuman(id, text);
    await ports.notifier.notify({ questId: id, kind: "needs_human", text, actions: ["approve", "reject", "stop"] });
    return outcome("halt", text);
  }
  await ports.vcs.merge(ops.repoPath(), pr.number);
  life.markMerged(id);
  await ports.notifier.notify({ questId: id, kind: "cleared", text: "quest cleared" });
  return outcome("success", "merged");
}

async function runApproval(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step, entering } = ctx;
  if (entering) {
    const text = await ops.render(stringOf(step.with.text, `${step.id}: approval required`));
    ops.d.life.event(ops.questId, "approval_requested", text);
    await ops.d.ports.notifier.notify({ questId: ops.questId, kind: "info", text, actions: ["approve", "reject"] });
  }
  return outcome("wait", "awaiting approval");
}

async function runNotify(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const text = await ops.render(stringOf(step.with.text, step.id));
  await ops.d.ports.notifier.notify({ questId: ops.questId, kind: "info", text });
  return outcome("success", text);
}

const always = () => true;
const never = () => false;

export const KINDS: Record<StepKindId, StepKind> = {
  plan: planKind,
  agent: {
    id: "agent",
    parallelSafe: (step, ops) => ops.bot(step.bot ?? "")?.access === "read-only",
    run: runAgentStep,
  },
  verify: { id: "verify", parallelSafe: always, run: runVerify },
  shell: { id: "shell", parallelSafe: never, run: runShell },
  "vcs.open-pr": { id: "vcs.open-pr", parallelSafe: never, run: runOpenPr },
  wait: { id: "wait", parallelSafe: never, run: runWait },
  "vcs.merge": { id: "vcs.merge", parallelSafe: never, run: runMerge },
  approval: { id: "approval", parallelSafe: never, run: runApproval },
  notify: { id: "notify", parallelSafe: always, run: runNotify },
};
