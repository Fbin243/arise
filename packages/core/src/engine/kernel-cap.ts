import { defineCapability } from "@arise/sdk/plugin";
import { bumpLoop, maxFixLoops } from "./human.js";
import { runWatcher } from "./watchers.js";
import { questFields, questVars, eventVars, renderTemplate } from "./quest-vars.js";
import { repoCap, switchRepo } from "./repo-cap.js";
import type { StepScope } from "./step-scope.js";
import type { Vars } from "./template.js";
import type { EventRef } from "../registry/schemas.js";
import { recordOf } from "../script/protocol.js";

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
    since(): number | undefined;
    setSince(at: number): void;
    handled(): string[];
    setHandled(ids: string[]): void;
    subscribe(refs: EventRef[]): void;
    unsubscribe(): void;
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
      since: () => stepState.waitingSince(questId, stepId),
      setSince: (at) => stepState.setWaitingSince(questId, stepId, at),
      handled: () => stepState.handled(questId, stepId),
      setHandled: (ids) => stepState.setHandled(questId, stepId, ids),
      subscribe: (refs) => {
        const cursor = d.store.events.maxRowid();
        for (const item of subscriptionsOf(refs)) {
          d.store.subscriptions.add({ questId, stepId, eventName: item.eventName, matchExpr: item.matchExpr, cursor });
        }
      },
      unsubscribe: () => d.store.subscriptions.dropStep(questId, stepId),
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

function matchOf(ref: EventRef): Record<string, unknown> {
  if (ref.if !== undefined && typeof ref.if !== "string") return recordOf(ref.if);
  return recordOf(ref.match);
}

function subscriptionsOf(refs: EventRef[]): Array<{ eventName: string; matchExpr: Record<string, unknown> }> {
  const grouped = new Map<string, Record<string, unknown>>();
  for (const ref of refs) {
    const match = matchOf(ref);
    if (!grouped.has(ref.event)) {
      grouped.set(ref.event, match);
      continue;
    }
    if (JSON.stringify(grouped.get(ref.event)) !== JSON.stringify(match)) grouped.set(ref.event, {});
  }
  return [...grouped].map(([eventName, matchExpr]) => ({ eventName, matchExpr }));
}
