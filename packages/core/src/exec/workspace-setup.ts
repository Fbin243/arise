import { tmpdir } from "node:os";
import { caps } from "@arise/sdk/plugin";
import type { ActionRegistry } from "../actions/registry.js";
import { join } from "node:path";
import type { PipelineDef } from "../registry/schemas/pipeline.js";
import type { OpenedWorkdir } from "../repo-port.js";
import { planWorkdir } from "../workdir.js";
import type { EngineDeps } from "./deps.js";
import { pendingConversations } from "./agent-continuation.js";

export function scratchRoot(d: EngineDeps): string {
  return join(d.home ?? tmpdir(), d.home === null ? "arise-workspaces" : "workspaces");
}

export function needsRepo(actions: ActionRegistry, def: PipelineDef): boolean {
  return def.steps.some((step) => actions.get(step.uses)?.def.requires.some((cap) => cap.id === caps.repo.id) === true);
}

export type WorkdirStep = { kind: "repo"; opened: Promise<OpenedWorkdir> } | { kind: "scratch"; dir: string } | { kind: "none" };

export function startWorkdir(d: EngineDeps, questId: string, def: PipelineDef): WorkdirStep {
  const q = d.store.quests.must(questId);
  if (q.workdir !== null) return { kind: "none" };
  const plan = planWorkdir({
    questId,
    hasRepo: q.repo_id !== null,
    hasAgentStep: def.steps.some((step) => step.uses === "agent"),
    root: scratchRoot(d),
  });
  if (plan.kind !== "repo") return plan;
  const repo = d.store.repos.must(q.repo_id);
  return { kind: "repo", opened: d.ports.repo.open({ questId, slug: q.slug, repoPath: repo.path, base: d.config.workspace.base }) };
}

export async function disposeWorkdir(d: EngineDeps, questId: string): Promise<void> {
  if (pendingConversations(d.store, questId)) return;
  const q = d.store.quests.get(questId);
  if (q === undefined || q.repo_id !== null || q.workdir === null || d.config.workspace.keep) return;
  if (q.workdir !== join(scratchRoot(d), questId)) return;
  try {
    await d.ports.workdir.remove(q.workdir);
  } catch (e) {
    d.life.event(questId, "workdir_cleanup_failed", e instanceof Error ? e.message : String(e));
  }
}
