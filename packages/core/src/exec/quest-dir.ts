import type { EngineDeps } from "./deps.js";

export function questDir(d: EngineDeps, questId: string): string {
  const quest = d.store.quests.must(questId);
  if (quest.workdir !== null) return quest.workdir;
  if (quest.repo_id !== null) return d.store.repos.must(quest.repo_id).path;
  return d.home ?? process.cwd();
}

export function hasRepo(d: EngineDeps, questId: string): boolean {
  return d.store.quests.must(questId).repo_id !== null;
}
