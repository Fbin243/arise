import { defineCapability } from "@arise/sdk/plugin";
import { type CallRequest, type CallState, ensureCall } from "./calls.js";
import { bumpLoop, maxFixLoops } from "./human.js";
import { runWatcher } from "./watchers.js";
import { questFields, questVars, eventVars, renderTemplate } from "./quest-vars.js";
import { repoCap, switchRepo } from "./repo-cap.js";
import type { StepScope } from "./step-scope.js";
import type { Vars } from "./template.js";
import { conversationSession } from "./conversation-policy.js";
import { mustAgent } from "./agent-run.js";

export interface WatchRequest {
  every: string;
  watcher?: string;
  with: Record<string, unknown>;
}

export interface KernelCap {
  watches: {
    ensure(request: WatchRequest): void;
    drop(): void;
    run(id: string, options: Record<string, unknown>): Promise<void>;
  };
  waiting: {
    resolve(outcome: "success" | "fail"): void;
  };
  calls: { ensure(request: CallRequest): Promise<CallState> };
  loops: { bump(max: number, exhausted: string): Promise<boolean>; maxFixLoops(): number };
  finished(): boolean;
  session(agent: string, name: string): string | undefined;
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
  return {
    watches: {
      ensure: (request) =>
        d.watches.ensure({
          questId,
          stepId,
          every: request.every,
          with: request.with,
          ...(request.watcher === undefined ? {} : { watcher: request.watcher }),
        }),
      drop: () => {
        d.watches.drop(questId, stepId);
        d.store.subscriptions.dropStep(questId, stepId);
      },
      run: async (id, options) => {
        const repoId = d.store.quests.must(questId).repo_id;
        const repoPath = repoId === null ? undefined : d.store.repos.must(repoId).path;
        await runWatcher(d, id, options, { questId, ...(repoPath === undefined ? {} : { repoPath }), source: `wait:${questId}:${stepId}` });
      },
    },
    waiting: {
      resolve: () => {
        throw new Error("wait.resolve is only available from an attempt-bound trigger");
      },
    },
    calls: { ensure: (request) => ensureCall(s, request) },
    loops: { bump: (max, exhausted) => bumpLoop(d, questId, { max, exhausted }), maxFixLoops: () => maxFixLoops(d, questId) },
    finished: () => {
      const q = d.store.quests.must(questId);
      return Boolean(q.completed || q.terminated);
    },
    switchRepo: (path) => switchRepo(s, path),
    publish: () => repoCap(s).publish(),
    session: (agent, name) => conversationSession(d, questId, mustAgent(d, agent), name),
    questFields: () => questFields(d, questId),
    vars: (extra) => questVars(d, questId, extra),
    eventVars,
    render: (template, extra) => Promise.resolve(renderTemplate(d, questId, template, extra)),
    triggerCron: (id) => {
      if (d.triggerCron === undefined) throw new Error(`cron.run is unavailable`);
      d.triggerCron(id);
    },
  };
}
