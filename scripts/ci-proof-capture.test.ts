import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identity } from "./ci-proof-data.js";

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

async function repository(root: string) {
  await mkdir(join(root, ".github/workflows"), { recursive: true });
  await mkdir(join(root, "packages/adapters"), { recursive: true });
  await mkdir(join(root, "packages/desktop/src-tauri"), { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ packageManager: `bun@${Bun.version}` }));
  await writeFile(join(root, "packages/adapters/package.json"), JSON.stringify({ dependencies: { "@opencode/client": "2.3.2" } }));
  await writeFile(join(root, ".github/workflows/ci.yml"), "workflow");
  await writeFile(join(root, "bun.lock"), "lock");
  await writeFile(join(root, "packages/desktop/src-tauri/Cargo.lock"), "cargo-lock");
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "base"]);
  const base = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-qb", "topic"]);
  await writeFile(join(root, "feature"), "feature");
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "head"]);
  const head = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-q", "main"]);
  git(root, ["merge", "-q", "--no-ff", "--no-edit", "topic"]);
  return { base, head, commit: git(root, ["rev-parse", "HEAD"]) };
}

test("isolated capture records the real two-parent checkout before tests and rejects a different checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-ci-capture-"));
  try {
    const refs = await repository(root);
    const event = {
      repository: { id: 10, full_name: "owner/repo" },
      pull_request: { number: 30, head: { sha: refs.head, repo: { id: 10 } }, base: { sha: refs.base, ref: "main", repo: { id: 10 } } },
    };
    await writeFile(join(root, "event.json"), JSON.stringify(event));
    const env = {
      HOME: root,
      PATH: "/usr/bin:/bin",
      GITHUB_EVENT_PATH: join(root, "event.json"),
      GITHUB_OUTPUT: join(root, "output"),
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_REPOSITORY_ID: "10",
      GITHUB_REF: "refs/pull/30/merge",
      GITHUB_SHA: refs.commit,
      GITHUB_RUN_ID: "20",
      GITHUB_RUN_ATTEMPT: "1",
    };
    const command = [process.execPath, join(import.meta.dir, "ci-proof-capture.ts")];
    const run = Bun.spawnSync(command, { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    expect({ code: run.exitCode, errors: run.stderr.toString() }).toEqual({ code: 0, errors: "" });
    const captured = identity(JSON.parse(await readFile(join(root, "proof.json"), "utf8")));
    expect(captured.commit).toBe(refs.commit);
    expect(captured.parents).toEqual([refs.base, refs.head]);
    expect(await readFile(join(root, "output"), "utf8")).toBe(`tested_sha=${refs.commit}\n`);
    const wrong = Bun.spawnSync(command, { cwd: root, env: { ...env, GITHUB_SHA: refs.head }, stdout: "pipe", stderr: "pipe" });
    expect(wrong.exitCode).not.toBe(0);
    expect(wrong.stderr.toString()).toContain("actual checkout differs");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
