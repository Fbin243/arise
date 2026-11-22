import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ConfigRuntime, RepoRuntime } from "./config-runtime.js";

function git(dir: string, args: string[]): void {
  const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "ignore", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString().trim()}`);
}

export function workspacePath(home: string, override?: string): string {
  return override ?? join(home, "workspace");
}

export function ensureWorkspace(config: ConfigRuntime, path: string): RepoRuntime {
  if (!existsSync(join(path, ".git"))) {
    mkdirSync(path, { recursive: true });
    git(path, ["init", "-q", "-b", "main"]);
    git(path, ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "commit", "-q", "--allow-empty", "-m", "workspace"]);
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
