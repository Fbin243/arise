import { expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runManagedCommand } from "@arise/sdk";
import { setup } from "./test-support.js";
import { ensureWorkspace, workspacePath } from "./workspace-repo.js";

test("workspace initialization uses managed commands and reuses the registered repository", async () => {
  const { engine, dir } = setup();
  const previous = Bun.env["ARISE_HOME"];
  Bun.env["ARISE_HOME"] = join(dir, "ownership-home");
  try {
    const path = workspacePath(dir);
    const repo = await ensureWorkspace(engine.config, path);
    expect(existsSync(join(path, ".git"))).toBe(true);
    expect(await ensureWorkspace(engine.config, path)).toBe(repo);
    const result = await runManagedCommand(["git", "log", "-1", "--format=%s"], { cwd: path });
    expect(result.stdout).toBe("workspace");
    expect(workspacePath(dir, "/explicit")).toBe("/explicit");
  } finally {
    if (previous === undefined) delete Bun.env["ARISE_HOME"];
    else Bun.env["ARISE_HOME"] = previous;
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("workspace initialization does not register a repository when managed execution fails", async () => {
  const { engine, dir } = setup();
  const previousHome = Bun.env["ARISE_HOME"];
  const previousPath = Bun.env["PATH"];
  Bun.env["ARISE_HOME"] = join(dir, "ownership-home");
  Bun.env["PATH"] = "/nonexistent";
  const path = join(dir, "failed-workspace");
  try {
    await expect(ensureWorkspace(engine.config, path)).rejects.toThrow();
    expect(engine.config.repoByPath(path)).toBeUndefined();
  } finally {
    if (previousHome === undefined) delete Bun.env["ARISE_HOME"];
    else Bun.env["ARISE_HOME"] = previousHome;
    if (previousPath === undefined) delete Bun.env["PATH"];
    else Bun.env["PATH"] = previousPath;
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
