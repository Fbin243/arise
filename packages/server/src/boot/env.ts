import { homedir } from "node:os";
import { join } from "node:path";

export type Vars = Record<string, string>;

export interface BootConfig {
  home: string;
  port: number;
  logLevel: string;
  tunnel: string;
  worktreeRoot: string;
  dashboardDir: string | undefined;
  workspace: string | undefined;
  locale: string | undefined;
}

export function readProcessEnv(): Vars {
  return Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));
}

export function bootConfig(vars: Vars): BootConfig {
  const home = vars["ARISE_HOME"] ?? join(homedir(), ".arise");
  return {
    home,
    port: Number(vars["ARISE_PORT"] ?? 7777),
    logLevel: vars["ARISE_LOG_LEVEL"] ?? "info",
    tunnel: vars["ARISE_TUNNEL"] ?? "quick",
    worktreeRoot: vars["ARISE_WORKTREE_ROOT"] ?? join(home, "worktrees"),
    dashboardDir: vars["ARISE_DASHBOARD_DIR"],
    workspace: vars["ARISE_WORKSPACE"],
    locale: vars["ARISE_LOCALE"],
  };
}

export function stopFilePath(home: string): string {
  return join(home, "STOP");
}
