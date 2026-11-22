import type { WaitOptions } from "../registry/action-options.js";
import { triggerFromDef } from "../triggers/compile.js";
import type { EngineDeps } from "./deps.js";
import { runWatcher } from "./watchers.js";
import type { WaitBinding } from "../store/wait-bindings.js";
import { recordOf } from "../script/protocol.js";
import { JOB_WATCH, JOB_QUEST_ADVANCE } from "../jobs/kinds.js";

export function bindWait(d: EngineDeps, at: { questId: string; stepId: string; maxWaitMin?: number }, options: WaitOptions): WaitBinding {
  const present = d.store.waits.forStep(at.questId, at.stepId);
  if (present !== undefined) return present;
  const binding = d.store.waits.create({
    questId: at.questId,
    stepId: at.stepId,
    cursor: d.store.events.maxRowid(),
    watch: options.watch ?? {},
  });
  d.store.stepState.setWaitingSince(at.questId, at.stepId, Date.now());
  if (at.maxWaitMin !== undefined) {
    d.store.jobs.enqueue({
      kind: JOB_QUEST_ADVANCE,
      payload: { questId: at.questId },
      runAt: Date.now() + at.maxWaitMin * 60_000,
      dedupeKey: `wait-timeout:${binding.token}`,
    });
  }
  options.triggers.forEach((trigger, index) => {
    const id = `wait:${binding.token}:${index}`;
    d.store.triggers.insert({ ...triggerFromDef({ ...trigger, id, enabled: true }, `wait:${binding.token}`), waitToken: binding.token });
  });
  return binding;
}

export async function startWaitWatch(d: EngineDeps, binding: WaitBinding): Promise<void> {
  const watch = binding.watch;
  const uses = watch["uses"];
  if (typeof uses !== "string") return;
  const options = recordOf(watch["with"]);
  const every = typeof watch["every"] === "string" ? watch["every"] : "60s";
  d.watches.ensure({ questId: binding.questId, stepId: binding.stepId, watcher: uses, with: options, every });
  if (d.watchers.has(uses)) {
    const instance = d.store.watches.byKey(`quest:${binding.questId}:${binding.stepId}`);
    if (instance !== undefined)
      d.store.jobs.enqueue({ kind: JOB_WATCH, payload: { instanceId: instance.id }, runAt: Date.now(), dedupeKey: `watch:${instance.id}` });
    return;
  }
  const repoId = d.store.quests.must(binding.questId).repo_id;
  const repoPath = repoId === null ? undefined : d.store.repos.must(repoId).path;
  try {
    await runWatcher(d, uses, options, {
      questId: binding.questId,
      ...(repoPath === undefined ? {} : { repoPath }),
      source: `wait:${binding.token}`,
    });
  } catch (error) {
    d.life.event(binding.questId, "poll_error", error instanceof Error ? error.message : String(error));
  }
}
