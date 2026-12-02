import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { runManagedCommand } from "@arise/sdk";
import type { ConfigRuntime, RepoRuntime } from "./config-runtime.js";

async function git(dir: string, args: string[]): Promise<void> {
  await runManagedCommand(["git", ...args], { cwd: dir, timeoutMs: 120_000 });
}

export function workspacePath(home: string, override?: string): string {
  return override ?? join(home, "workspace");
}

export async function ensureWorkspace(config: ConfigRuntime, path: string): Promise<RepoRuntime> {
  if (!existsSync(join(path, ".git"))) {
    mkdirSync(path, { recursive: true });
    await git(path, ["init", "-q", "-b", "main"]);
    await git(path, ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "commit", "-q", "--allow-empty", "-m", "workspace"]);
  }
  return config.repoByPath(path) ?? config.registerRepo(path);
}

export function defaultRepo(config: Pick<ConfigRuntime, "home" | "repoByPath" | "repos" | "workspaceOverride">): RepoRuntime {
  const own = config.home === null ? undefined : config.repoByPath(workspacePath(config.home, config.workspaceOverride));
  const [first] = config.repos.values();
  const repo = own ?? first;
  if (repo === undefined) throw new Error("no repository registered");
  return repo;
}
