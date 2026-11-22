import { runWatcher, type WatcherDeps, type WatcherRun, type WatcherScope } from "./watchers.js";

export type ProbeDeps = WatcherDeps;
export type ProbeScope = WatcherScope;
export type ProbeRun = WatcherRun;

export function runProbe(d: ProbeDeps, probeId: string, options: Record<string, unknown>, scope: ProbeScope): Promise<ProbeRun> {
  return runWatcher(d, probeId, options, scope);
}
