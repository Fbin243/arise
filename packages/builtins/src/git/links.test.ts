import { afterEach, beforeEach, expect, test } from "bun:test";
import { execa } from "execa";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoCommit, readGuard } from "./links.js";
import type { AgentCall } from "./types.js";

const RESULT = { sessionId: "s", text: "t", costUsd: 0, tokens: 0 };
const originalHome = process.env["ARISE_HOME"];
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "arise-links-home-"));
  process.env["ARISE_HOME"] = home;
});

afterEach(() => {
  if (originalHome === undefined) delete process.env["ARISE_HOME"];
  else process.env["ARISE_HOME"] = originalHome;
  rmSync(home, { recursive: true, force: true });
});

async function dirOf(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "arise-link-"));
  await execa("git", ["init", "-b", "main", dir]);
  return dir;
}

function call(dir: string, over: Partial<AgentCall> = {}): AgentCall {
  return { questId: "q", stepId: "build", agent: "worker", write: true, dir, checkpoint: undefined, ...over };
}

test("auto commit requires an explicit checkpoint and a write agent", async () => {
  const saved: string[] = [];
  const link = autoCommit(async (_dir, message) => {
    saved.push(message);
    return true;
  });
  await link.after?.(call("/x", { write: false }));
  await link.after?.(call("/x", { write: false, checkpoint: "custom" }));
  await link.after?.(call("/x"));
  await link.after?.(call("/x", { checkpoint: "custom" }));
  expect(saved).toEqual(["custom"]);
  expect(link.id).toBe("repo.autoCommit");
});

test("read guard lets write agents through and rolls back a read-only agent that edits files", async () => {
  const dir = await dirOf();
  const guard = readGuard();
  expect(await guard.around?.(call(dir), async () => RESULT)).toEqual(RESULT);
  expect(await guard.around?.(call(dir, { write: false }), async () => RESULT)).toEqual(RESULT);
  await expect(
    guard.around?.(call(dir, { write: false }), async () => {
      writeFileSync(join(dir, "oops.txt"), "x");
      return RESULT;
    }),
  ).rejects.toThrow("read-only agent worker modified the worktree");
  expect((await execa("git", ["status", "--porcelain"], { cwd: dir })).stdout).toBe("");
});
