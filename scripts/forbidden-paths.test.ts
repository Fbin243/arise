import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "bun:test";
import { checkPaths } from "./forbidden-paths.ts";

function git(root: string, args: string[]): void {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

test("index paths catch staged additions, missing files and unusual names without reading content", () => {
  const root = mkdtempSync(join(tmpdir(), "forbidden-paths-"));
  try {
    git(root, ["init", "-q"]);
    writeFileSync(join(root, "README.md"), Buffer.from([0, 1, 2]));
    git(root, ["add", "README.md"]);
    expect(checkPaths(root)).toBe(0);
    const path = "nested\nquoted/local/private.txt";
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "private");
    git(root, ["add", path]);
    expect(checkPaths(root)).toBe(1);
    rmSync(join(root, path));
    expect(checkPaths(root)).toBe(1);
    git(root, ["rm", "--cached", path]);
    expect(checkPaths(root)).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("path command rejects obsolete flags and strict mode without history", () => {
  for (const flag of ["--staged", "--unknown", "--strict"]) {
    const result = Bun.spawnSync(["bun", join(import.meta.dir, "forbidden-paths.ts"), flag], { stdout: "pipe", stderr: "pipe" });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("usage:");
  }
});

test("path command fails closed outside a repository", () => {
  const root = mkdtempSync(join(tmpdir(), "forbidden-paths-empty-"));
  try {
    expect(() => checkPaths(root)).toThrow("git ls-files failed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
