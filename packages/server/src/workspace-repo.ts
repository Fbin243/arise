import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Engine, RepoRuntime } from "./engine.js";

function git(dir: string, args: string[]): void {
  const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "ignore", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString().trim()}`);
}

export function workspacePath(home: string): string {
  return process.env.ARISE_WORKSPACE ?? join(home, "workspace");
}

export function ensureWorkspace(engine: Engine, home: string): RepoRuntime {
  const path = workspacePath(home);
  if (!existsSync(join(path, ".git"))) {
    mkdirSync(path, { recursive: true });
    git(path, ["init", "-q", "-b", "main"]);
    git(path, ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "commit", "-q", "--allow-empty", "-m", "workspace"]);
  }
  return engine.repoByPath(path) ?? engine.addRepo(path);
}

export function defaultRepo(engine: Engine): RepoRuntime {
  const home = engine.home;
  const own = home === null ? undefined : engine.repoByPath(workspacePath(home));
  const [first] = engine.repos.values();
  const repo = own ?? first;
  if (repo === undefined) throw new Error("no repository registered");
  return repo;
}
