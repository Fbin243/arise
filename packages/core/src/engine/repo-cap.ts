import type { RepoCap, ShellCap } from "@arise/sdk/plugin";
import { required } from "../required.js";
import { block } from "./human.js";
import { workspaceDelta } from "./quest-vars.js";
import type { StepScope } from "./step-scope.js";

export function repoCap(s: StepScope): RepoCap {
  const { d, questId } = s;
  const quest = () => d.store.quests.must(questId);
  const dir = (): string => required(quest().worktree, "workspace");
  const base = (): string => d.config.workspace.baseBranch;
  return {
    dir,
    path: () => d.store.repos.must(quest().repo_id).path,
    baseBranch: base,
    commit: (message) => d.ports.workspace.commitAll(dir(), message),
    diff: () => workspaceDelta(d, questId),
    headSha: () => d.ports.workspace.headSha(dir()),
    commitsAhead: () => d.ports.workspace.commitsAhead(dir(), base()),
    rebaseAndPush: async () => {
      const rebased = await d.ports.workspace.rebase(dir(), base());
      if (!rebased.ok) {
        await block(d, questId, "rebase conflict");
        return false;
      }
      await d.ports.workspace.push(dir(), required(quest().branch, "branch"));
      d.life.markPushed(questId);
      return true;
    },
    switchTo: async (path) => {
      if (d.useRepo === undefined) throw new Error("this engine cannot switch repositories");
      const id = await d.useRepo(path);
      const q = quest();
      if (id === q.repo_id) return;
      const repo = d.store.repos.must(id);
      const created = await d.ports.workspace.create(repo.path, required(q.branch, "branch"), base());
      d.life.switchRepo(questId, id, created);
      if (q.worktree !== null) await d.ports.workspace.remove(q.worktree).catch(() => undefined);
    },
  };
}

export function shellCap(s: StepScope): ShellCap {
  const { d, questId } = s;
  return { run: (commands) => d.ports.shell.run(required(d.store.quests.must(questId).worktree, "workspace"), commands) };
}
