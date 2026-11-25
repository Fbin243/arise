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
