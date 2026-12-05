import { type WorktreeListItem, type WorktreeSwitchPlan, planWorktreeSwitch } from "@arise/builtins";
import { fallbackValue, ignoreFailure } from "@arise/sdk/ports";
import { abortSession, type QuestRow } from "@arise/core";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

function worktreesInUse(engine: QuestService, q: QuestRow): Map<string, string> {
  const used = new Map<string, string>();
  for (const other of engine.store.quests.all()) {
    const inProgress = other.terminated === 0 && other.completed === 0;
    if (other.id !== q.id && other.repo_id === q.repo_id && inProgress && other.workdir !== null) used.set(other.workdir, other.id);
  }
  return used;
}

export async function listWorktrees(engine: QuestService, questId: string): Promise<WorktreeListItem[]> {
  const q = engine.store.quests.get(questId);
  if (!q) throw new HttpError(404, "not found");
  if (q.repo_id === null) throw new HttpError(409, "quest has no repository");
  const used = worktreesInUse(engine, q);
  const list = await engine.ports.repo.workdirs(engine.config.repoRuntimeOf(questId).path);
  return list.map((w) => ({ dir: w.dir, branch: w.ref, head: w.head, current: w.dir === q.workdir, usedBy: used.get(w.dir) ?? null }));
}

export async function switchWorktree(engine: QuestService, questId: string, target: string, confirm: boolean): Promise<WorktreeSwitchPlan> {
  const q = engine.store.quests.must(questId);
  const rt = engine.config.repoRuntimeOf(questId);
  const { repo } = engine.ports;
  const listed = await repo.workdirs(rt.path);
  const dirty =
    q.workdir === null
      ? false
      : await fallbackValue(repo.dirty(q.workdir), false, (message) => {
          engine.life.event(questId, "repo.dirty", message);
        });
  const plan = planWorktreeSwitch({
    quest: q,
    worktrees: listed.map((w) => ({ dir: w.dir, branch: w.ref, head: w.head })),
    target,
    baseBranch: rt.config.workspace.base,
    usedByOthers: new Set(worktreesInUse(engine, q).keys()),
    dirty,
    runningStep: rt.pipeline.guarded(questId),
    confirm,
  });
  if (plan.kind !== "switch") return plan;
  if (plan.abort && q.session_id)
    await ignoreFailure(abortSession(engine.runtimeScope, q.session_id), (message) => {
      engine.life.event(questId, "runtime.abort", message);
    });
  engine.life.switchWorkdir(questId, plan.dir, plan.branch);
  if (plan.abort) engine.life.needsHuman(questId, "worktree switched");
  return plan;
}
