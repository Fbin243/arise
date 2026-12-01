import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkedTarget } from "./ci-proof-target.js";

function git(root: string, args: string[]): string {
  const child = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    cwd: root,
    env: { HOME: root, PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return child.stdout.toString().trim();
}

test("consumer target must be the actual checkout and the Actions event commit, including annotated tags", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-ci-target-"));
  try {
    git(root, ["init", "-q"]);
    git(root, ["commit", "--allow-empty", "-qm", "fixture"]);
    const first = git(root, ["rev-parse", "HEAD"]);
    git(root, ["tag", "-a", "fixture", "-m", "fixture"]);
    const tag = git(root, ["rev-parse", "refs/tags/fixture"]);
    expect(tag).not.toBe(first);
    await expect(checkedTarget(first, {}, root)).resolves.toBe(first);
    await expect(checkedTarget(first, { GITHUB_ACTIONS: "true", GITHUB_SHA: tag }, root)).resolves.toBe(first);
    await expect(checkedTarget(first, { GITHUB_ACTIONS: "true" }, root)).rejects.toThrow("string");
    git(root, ["commit", "--allow-empty", "-qm", "next"]);
    const next = git(root, ["rev-parse", "HEAD"]);
    await expect(checkedTarget(first, {}, root)).rejects.toThrow("actual checkout");
    await expect(checkedTarget(next, { GITHUB_ACTIONS: "true", GITHUB_SHA: first }, root)).rejects.toThrow("platform event");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
