import { homedir } from "node:os";
import { join } from "node:path";

export type Vars = Record<string, string>;

export interface BootConfig {
  home: string;
  host: string;
  allowedHosts: string[];
  port: number;
  webhookPort: number;
  logLevel: string;
  tunnel: string;
  worktreeRoot: string;
  dashboardDir: string | undefined;
  workspace: string | undefined;
  locale: string | undefined;
  parentPid: number | undefined;
  parentStartId: string | undefined;
}

export function readProcessEnv(): Vars {
  return Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));
}

function parsePid(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  const pid = Number(raw);
  return Number.isSafeInteger(pid) && pid > 1 ? pid : undefined;
}

export function bootConfig(vars: Vars): BootConfig {
  const home = vars["ARISE_HOME"] ?? join(homedir(), ".arise");
  return {
    home,
    host: vars["ARISE_HOST"] ?? "127.0.0.1",
    allowedHosts: (vars["ARISE_ALLOWED_HOSTS"] ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ""),
    port: Number(vars["ARISE_PORT"] ?? 7777),
    webhookPort: Number(vars["ARISE_WEBHOOK_PORT"] ?? Number(vars["ARISE_PORT"] ?? 7777) + 1),
    logLevel: vars["ARISE_LOG_LEVEL"] ?? "info",
    tunnel: vars["ARISE_TUNNEL"] ?? "none",
    worktreeRoot: vars["ARISE_WORKTREE_ROOT"] ?? join(home, "worktrees"),
    dashboardDir: vars["ARISE_DASHBOARD_DIR"],
    workspace: vars["ARISE_WORKSPACE"],
    locale: vars["ARISE_LOCALE"],
    parentPid: parsePid(vars["ARISE_PARENT_PID"]),
    parentStartId: vars["ARISE_PARENT_START_ID"]?.trim() ? vars["ARISE_PARENT_START_ID"] : undefined,
  };
}

export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "::1" || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

export function stopFilePath(home: string): string {
  return join(home, "STOP");
}

export function pidFilePath(home: string): string {
  return join(home, "state", "daemon.pid");
}

export interface UpgradeConfig {
  enabled: boolean;
  drainMs: number;
  readinessMs: number;
}

function positive(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return raw !== undefined && Number.isSafeInteger(value) && value >= 1000 ? value : fallback;
}

export function upgradeConfig(vars: Vars): UpgradeConfig {
  const host = vars["ARISE_HOST"] ?? "127.0.0.1";
  const flag = vars["ARISE_UPGRADE_ENABLED"];
  return {
    enabled: flag === undefined ? isLoopbackHost(host) : flag === "true",
    drainMs: positive(vars["ARISE_UPGRADE_DRAIN_MS"], 300_000),
    readinessMs: positive(vars["ARISE_UPGRADE_READINESS_MS"], 60_000),
  };
}
