import { expect, test } from "bun:test";
import { execa } from "execa";
import { mkdtempSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchComparison, exportPatch, resolveRevision, revisionChanges, revisionPatch } from "./workdir-history.js";

async function repository() {
  const dir = mkdtempSync(join(tmpdir(), "arise-history-"));
  const run = (args: string[]) => execa("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  await run(["init", "-b", "main"]);
  writeFileSync(join(dir, "old.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(dir, "gone.txt"), "gone\n");
  await run(["add", "."]);
  await run(["commit", "-m", "base"]);
  await run(["switch", "-c", "quest"]);
  renameSync(join(dir, "old.txt"), join(dir, "renamed.txt"));
  rmSync(join(dir, "gone.txt"));
  writeFileSync(join(dir, "new.txt"), "new\n");
  await run(["add", "."]);
  await run(["commit", "-m", "step"]);
  return { dir, run };
}

test("historical reads use only the requested revisions, with rename stats and bounded results", async () => {
  const { dir } = await repository();
  const cmp = await branchComparison(dir, "main", "quest");
  expect(cmp).not.toBeNull();
  if (!cmp?.head) throw new Error("missing comparison");
  writeFileSync(join(dir, "new.txt"), "unrelated working edit\n");
  const changes = await revisionChanges(dir, cmp, 100);
  expect(changes.files.find((item) => item.path === "renamed.txt")).toMatchObject({ from: "old.txt", state: "saved", kind: "renamed" });
  expect(changes.files.find((item) => item.path === "new.txt")?.added).toBe(1);
  expect((await revisionChanges(dir, cmp, 1)).truncated).toBe(true);
  const patch = await revisionPatch(dir, "new.txt", null, {
    mergeBase: cmp.mergeBase,
    head: cmp.head,
    context: 3,
    ignoreWhitespace: false,
    maxLines: 100,
  });
  expect(patch.hunks[0]?.lines.some((line) => line.text === "new")).toBe(true);
  expect(JSON.stringify(patch)).not.toContain("unrelated");
  expect(await branchComparison(dir, "main", "missing")).toBeNull();
  expect(await resolveRevision(dir, "--help")).toBeNull();
});

test("download patches preserve final newline and include untracked text and binary additions", async () => {
  const { dir, run } = await repository();
  const head = await resolveRevision(dir, "HEAD");
  if (!head) throw new Error("missing revision");
  writeFileSync(join(dir, "extra.txt"), "extra\n");
  writeFileSync(join(dir, "binary.dat"), new Uint8Array([0, 1, 2]));
  const opts = { mergeBase: head, context: 3, ignoreWhitespace: false, maxLines: 100 };
  const text = await exportPatch(dir, opts);
  expect(text).toContain("+extra\n");
  expect(text).toContain("GIT binary patch");
  expect(text.endsWith("\n")).toBe(true);
  await execa("git", ["apply", "--check", "--reverse", "-"], { cwd: dir, input: text });
  expect(await exportPatch(dir, { ...opts, paths: ["extra.txt"] })).not.toContain("binary.dat");
  await run(["status", "--short"]);
});
