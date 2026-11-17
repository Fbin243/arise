import type { PrSnapshot } from "../ports.js";
import { type Watcher, WatcherSchema } from "../registry/schemas.js";
import { type QuestOps, type StepContext, type StepOutcome, outcome } from "./context.js";
import type { WatcherKind, WatcherPoll } from "./watchers.js";

function stringsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

interface Bound {
  watcher: Watcher;
  kind: WatcherKind;
}

const LEGACY = WatcherSchema.parse({ id: "pr-status", kind: "vcs.pr" });

function bindWatchers(ops: QuestOps, ids: string[]): Bound[] | string {
  const defs: Watcher[] = [];
  for (const id of ids) {
    const e = ops.d.watchers.get(id);
    if (!e?.enabled) return `unknown or disabled watcher ${id}`;
    defs.push(e.value);
  }
  if (defs.length === 0) defs.push(LEGACY);
  const out: Bound[] = [];
  for (const watcher of defs) {
    const kind = ops.d.kinds.watchers.get(watcher.kind);
    if (!kind) return `unknown watcher kind ${watcher.kind}`;
    out.push({ watcher, kind });
  }
  return out;
}

export function prFetcher(ops: QuestOps): () => Promise<PrSnapshot | undefined> {
  let pending: Promise<PrSnapshot | undefined> | undefined;
  return () => {
    pending ??= (async () => {
      const row = ops.d.store.pr(ops.questId);
      if (!row) return undefined;
      const snap = await ops.d.ports.vcs.getPr(ops.repoPath(), row.number);
      ops.d.life.recordPr(ops.questId, snap);
      ops.snapshot = snap;
      return snap;
    })();
    return pending;
  };
}

async function runFixer(ops: QuestOps, target: string, body: string): Promise<StepOutcome> {
  if (!(await ops.bumpLoop(ops.d.config.limits.maxFixLoops, "fix loop limit exceeded"))) return outcome("halt");
  if (await ops.bail()) return outcome("halt");
  await ops.agent(target, body);
  if (await ops.bail()) return outcome("halt");
  await ops.d.ports.workspace.commitAll(ops.dir(), `quest: ${target} fix`);
  if (!(await ops.rebaseAndPush())) return outcome("halt");
  return outcome("wait", `${target} pushed a fix`);
}

export async function pollWatchers(ops: QuestOps, ctx: StepContext | undefined, bound: Bound[]): Promise<WatcherPoll[]> {
  const pr = prFetcher(ops);
  const polls: WatcherPoll[] = [];
  for (const b of bound) {
    const poll = await b.kind.poll({ ops, step: ctx?.step, watcher: b.watcher, pr }, b.watcher.with);
    for (const ev of poll.events ?? []) ops.d.life.nudge(ops.questId, ev.target, ev.body, ev.key);
    polls.push(poll);
  }
  return polls;
}

export async function runWait(ctx: StepContext): Promise<StepOutcome> {
  const { ops, step } = ctx;
  const id = ops.questId;
  const bound = bindWatchers(ops, step.watchers);
  if (typeof bound === "string") {
    await ops.block(`${step.id}: ${bound}`);
    return outcome("halt");
  }
  if (!ops.d.store.pr(id) && bound.some((b) => b.kind.needsPr)) {
    await ops.block(`${step.id}: no pull request to wait on`);
    return outcome("halt");
  }
  const q = ops.quest();
  if (q.merged || q.terminated) return outcome("halt");
  for (const target of stringsOf(step.with.fixers)) {
    const body = ops.d.life.drainMessages(id, target);
    if (body) return runFixer(ops, target, body);
  }
  const polls = await pollWatchers(ops, ctx, bound);
  const detail = polls.map((p, i) => `${bound[i]?.watcher.id ?? "watcher"}: ${p.detail}`).join("; ");
  if (polls.some((p) => p.failed)) return outcome("fail", detail);
  if (polls.every((p) => p.fired)) return outcome("success", polls.length === 1 ? (polls[0]?.detail ?? "") : detail);
  if (ops.quest().merged) return outcome("halt", "merged");
  return outcome("wait", polls.length === 1 ? (polls[0]?.detail ?? "") : detail);
}
