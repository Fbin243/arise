import { appendFileSync } from "node:fs";
import { startupProfilePath } from "./env.js";

type Phase =
  | "compiled-entry"
  | "cli-import-start"
  | "cli-import-end"
  | "daemon-import-start"
  | "daemon-import-end"
  | "upgrade-launch-checked"
  | "home-locked"
  | "assets-start"
  | "assets-end"
  | "runtime-start"
  | "runtime-end"
  | "database-start"
  | "database-end"
  | "workspace-start"
  | "workspace-end"
  | "registry-end"
  | "listeners-start"
  | "listeners-end"
  | "health-response";

function importStart(): string | undefined {
  const mark = performance.getEntriesByName("arise-daemon-import", "mark").at(-1);
  performance.clearMarks("arise-daemon-import");
  if (mark === undefined || !("detail" in mark)) return undefined;
  const detail = mark.detail;
  if (typeof detail !== "string" || !/^\{"ns":"\d+","cpuUs":\{"user":\d+,"system":\d+\}\}$/.test(detail)) return undefined;
  return detail.slice(1, -1);
}

export function startupProfiler(path: string | undefined): (phase: Phase) => void {
  if (path === undefined) return () => {};
  let active = true;
  const seen = new Set<Phase>();
  return (phase) => {
    if (!active || seen.has(phase)) return;
    seen.add(phase);
    const timing =
      phase === "daemon-import-start"
        ? importStart()
        : JSON.stringify({ ns: process.hrtime.bigint().toString(), cpuUs: process.cpuUsage() }).slice(1, -1);
    if (timing === undefined) return;
    try {
      appendFileSync(path, `{"phase":"${phase}",${timing}}\n`, { mode: 0o600 });
    } catch {
      active = false;
    }
    if (phase === "health-response") active = false;
  };
}

export const markStartup = startupProfiler(startupProfilePath());
