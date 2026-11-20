import { defineCapability } from "@arise/sdk/plugin";
import { bumpLoop, maxFixLoops } from "./human.js";
import { runProbe } from "./probes.js";
import { questFields, questVars, eventVars, renderTemplate } from "./quest-vars.js";
import { repoCap, switchRepo } from "./repo-cap.js";
import type { StepScope } from "./step-scope.js";
import type { Vars } from "./template.js";

export interface PollRequest {
  every: string;
  probe?: string;
  with: Record<string, unknown>;
}

export interface KernelCap {
  polls: {
    ensure(request: PollRequest): void;
    drop(): void;
    probe(id: string, options: Record<string, unknown>): Promise<void>;
  };
  waiting: {
    since(): number | undefined;
    setSince(at: number): void;
    handled(): string[];
    setHandled(ids: string[]): void;
  };
  loops: { bump(max: number, exhausted: string): Promise<boolean>; maxFixLoops(): number };
  finished(): boolean;
  switchRepo(path: string): Promise<void>;
  publish(): Promise<boolean>;
  questFields(): Record<string, string>;
  vars(extra?: Vars): Vars;
  eventVars(payload: Record<string, unknown>): Vars;
  render(template: string, extra?: Vars): Promise<string>;
  triggerCron(id: string): void;
}

export const kernel = defineCapability<KernelCap>("kernel");

export function kernelCap(s: StepScope): KernelCap {
  const { d, questId } = s;
  const stepId = s.step.id;
  const { stepState } = d.store;
  return {
    polls: {
      ensure: (request) => d.polls.ensure({ questId, stepId, ...request }),
      drop: () => d.polls.drop(questId, stepId),
      probe: async (id, options) => {
        const repoId = d.store.quests.must(questId).repo_id;
        const repoPath = repoId === null ? undefined : d.store.repos.must(repoId).path;
        await runProbe(d, id, options, { questId, ...(repoPath === undefined ? {} : { repoPath }), source: `wait:${questId}:${stepId}` });
      },
    },
    waiting: {
      since: () => stepState.waitingSince(questId, stepId),
      setSince: (at) => stepState.setWaitingSince(questId, stepId, at),
      handled: () => stepState.handled(questId, stepId),
      setHandled: (ids) => stepState.setHandled(questId, stepId, ids),
    },
    loops: { bump: (max, exhausted) => bumpLoop(d, questId, { max, exhausted }), maxFixLoops: () => maxFixLoops(d, questId) },
    finished: () => {
      const q = d.store.quests.must(questId);
      return Boolean(q.completed || q.terminated);
    },
    switchRepo: (path) => switchRepo(s, path),
    publish: () => repoCap(s).publish(),
    questFields: () => questFields(d, questId),
    vars: (extra) => questVars(d, questId, extra),
    eventVars,
    render: (template, extra) => renderTemplate(d, questId, template, extra),
    triggerCron: (id) => {
      if (d.triggerCron === undefined) throw new Error(`cron.run is unavailable`);
      d.triggerCron(id);
    },
  };
}
