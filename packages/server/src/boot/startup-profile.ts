import { appendFileSync } from "node:fs";
import { startupProfilePath } from "./env.js";
import { startupClockNs } from "./startup-clock.js";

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
  if (typeof detail !== "string") return undefined;
  const match = /^\{"ns":"(\d+)",("cpuUs":\{"user":\d+,"system":\d+\})\}$/.exec(detail);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const before = process.hrtime.bigint();
  const shared = startupClockNs();
  const after = process.hrtime.bigint();
  const ns = shared - ((before + after) / 2n - BigInt(match[1]));
  return `"ns":"${ns}",${match[2]}`;
}

export function startupProfiler(path: string | undefined): (phase: Phase) => void {
  if (path === undefined) return () => {};
  let active = true;
  const seen = new Set<Phase>();
  return (phase) => {
    if (!active || seen.has(phase)) return;
    seen.add(phase);
    try {
      const timing =
        phase === "daemon-import-start"
          ? importStart()
          : JSON.stringify({ ns: startupClockNs().toString(), cpuUs: process.cpuUsage() }).slice(1, -1);
      if (timing === undefined) return;
      appendFileSync(path, `{"phase":"${phase}",${timing}}\n`, { mode: 0o600 });
    } catch {
      active = false;
    }
    if (phase === "health-response") active = false;
  };
}

export const markStartup = startupProfiler(startupProfilePath());
