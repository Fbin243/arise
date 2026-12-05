import { describe, expect, it } from "bun:test";
import { execa } from "execa";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisonOf, isGitWorkdir, listChanges } from "./workdir-changes.js";
import { UnsafePathError, normalizeRelative, requireFile, resolveInside } from "./workdir-paths.js";
import { listEntries, readContent, readPatch } from "./workdir-read.js";
import { restoreFiles, revertHunks } from "./workdir-restore.js";
import { SNAPSHOT_KEEP, createSnapshot, dropSnapshot, listSnapshots, undoSnapshot } from "./workdir-snapshot.js";

const ID = ["-c", "user.name=t", "-c", "user.email=t@t"];
const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);

async function initRepo() {
  const root = mkdtempSync(join(tmpdir(), "arise-wd-"));
  const repo = join(root, "proj");
  await execa("git", ["init", "-b", "main", repo]);
  writeFileSync(join(repo, "a.txt"), `${LINES.join("\n")}\n`);
  writeFileSync(join(repo, "old name.txt"), "keep me\nfor rename\nthird\n");
  writeFileSync(join(repo, "gone.txt"), "bye\n");
  writeFileSync(join(repo, ".gitignore"), "ignored/\n");
  await execa("git", ["add", "-A"], { cwd: repo });
  await execa("git", [...ID, "commit", "-m", "init"], { cwd: repo });
  await execa("git", ["checkout", "-b", "work"], { cwd: repo });
  return { root, repo };
}

async function commitAll(repo: string, message: string) {
  await execa("git", ["add", "-A"], { cwd: repo });
  await execa("git", [...ID, "commit", "-m", message], { cwd: repo });
}

function edited(changes: Record<number, string>): string {
  return `${LINES.map((l, i) => changes[i] ?? l).join("\n")}\n`;
}

const PATCH = { context: 3, ignoreWhitespace: false, maxLines: 20_000 };

describe("workdir changes", () => {
  it("lists saved, pending, renamed, deleted and untracked files against the merge base", async () => {
    const { repo } = await initRepo();
    expect(await isGitWorkdir(repo)).toBe(true);
    writeFileSync(join(repo, "a.txt"), edited({ 1: "saved" }));
    renameSync(join(repo, "old name.txt"), join(repo, "new name.txt"));
    await commitAll(repo, "saved");
    writeFileSync(join(repo, "a.txt"), edited({ 1: "saved", 20: "pending" }));
    rmSync(join(repo, "gone.txt"));
    writeFileSync(join(repo, "ñew.txt"), "x\ny\n");
    writeFileSync(join(repo, "bin.dat"), new Uint8Array([0, 1, 2]));
    mkdirSync(join(repo, "ignored"));
    writeFileSync(join(repo, "ignored", "skip.txt"), "no");
    const cmp = await comparisonOf(repo, "main");
    expect(cmp.base).toBe("main");
    const result = await listChanges(repo, cmp, 100);
    const by = new Map(result.files.map((f) => [f.path, f]));
    expect(by.get("a.txt")).toMatchObject({ kind: "modified", state: "both", added: 2, deleted: 2 });
    expect(by.get("new name.txt")).toMatchObject({ kind: "renamed", from: "old name.txt", state: "saved" });
    expect(by.get("gone.txt")).toMatchObject({ kind: "deleted", state: "pending", deleted: 1 });
    expect(by.get("ñew.txt")).toMatchObject({ kind: "untracked", added: 2 });
    expect(by.get("bin.dat")).toMatchObject({ kind: "untracked", binary: true });
    expect(by.has("ignored/skip.txt")).toBe(false);
    expect(result.truncated).toBe(false);
    expect((await listChanges(repo, cmp, 2)).files).toHaveLength(2);
    expect((await listChanges(repo, cmp, 2)).truncated).toBe(true);
  });

  it("falls back when the base is missing or nothing is committed", async () => {
    const root = mkdtempSync(join(tmpdir(), "arise-wd-"));
    await execa("git", ["init", "-b", "main", root]);
    writeFileSync(join(root, "f.txt"), "1\n");
    await execa("git", ["add", "f.txt"], { cwd: root });
    const empty = await comparisonOf(root, "main");
    expect(empty.head).toBeNull();
    expect((await listChanges(root, empty, 10)).files[0]).toMatchObject({ path: "f.txt", kind: "added", state: "pending" });
    await execa("git", [...ID, "commit", "-m", "x"], { cwd: root });
    const missing = await comparisonOf(root, "nope");
    expect(missing.mergeBase).toBe(missing.head ?? "");
    expect(await isGitWorkdir(mkdtempSync(join(tmpdir(), "arise-plain-")))).toBe(false);
    mkdirSync(join(root, "sub"));
    expect(await isGitWorkdir(join(root, "sub"))).toBe(false);
  });
});

describe("workdir reads", () => {
  it("lists one directory level with ignore marks", async () => {
    const { repo } = await initRepo();
    mkdirSync(join(repo, "ignored"));
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src", "x.ts"), "x");
    const top = await listEntries(repo, "", { vcs: true, limit: 100 });
    expect(top.entries[0]?.type).toBe("dir");
    expect(top.entries.find((e) => e.name === "ignored")?.ignored).toBe(true);
    expect(top.entries.some((e) => e.name === ".git")).toBe(false);
    expect((await listEntries(repo, "src", { vcs: false, limit: 100 })).entries).toEqual([
      { name: "x.ts", path: "src/x.ts", type: "file", size: 1, ignored: false },
    ]);
    expect((await listEntries(repo, "", { vcs: false, limit: 1 })).truncated).toBe(true);
  });

  it("reads patches for tracked, renamed and untracked files", async () => {
    const { repo } = await initRepo();
    renameSync(join(repo, "old name.txt"), join(repo, "new name.txt"));
    writeFileSync(join(repo, "new name.txt"), "keep me\nfor rename\nchanged\n");
    await commitAll(repo, "rename");
    writeFileSync(join(repo, "fresh.txt"), "hello\n");
    const cmp = await comparisonOf(repo, "main");
    const renamed = await readPatch(repo, "new name.txt", "old name.txt", { ...PATCH, mergeBase: cmp.mergeBase });
    expect(renamed.hunks[0]?.lines.filter((l) => l.kind !== "context").map((l) => l.text)).toEqual(["third", "changed"]);
    const fresh = await readPatch(repo, "fresh.txt", null, { ...PATCH, mergeBase: cmp.mergeBase });
    expect(fresh.hunks[0]?.lines).toEqual([{ kind: "add", text: "hello", old: null, new: 1 }]);
  });

  it("reads content at work, head and base with binary and size limits", async () => {
    const { repo } = await initRepo();
    writeFileSync(join(repo, "a.txt"), "now\n");
    writeFileSync(join(repo, "bin.dat"), new Uint8Array([0, 1]));
    const cmp = await comparisonOf(repo, "main");
    const work = await readContent(repo, "a.txt", { rev: "work", revision: null, maxBytes: 100 });
    expect(work).toMatchObject({ exists: true, text: "now\n", truncated: false });
    const head = await readContent(repo, "a.txt", { rev: "head", revision: cmp.head, maxBytes: 7 });
    expect(head).toMatchObject({ exists: true, text: "line 1\n", truncated: true });
    const whole = await readContent(repo, "a.txt", { rev: "base", revision: cmp.mergeBase, maxBytes: 1000 });
    expect(whole.text?.endsWith("\n")).toBe(true);
    expect(whole.text?.length).toBe(whole.size);
    expect(await readContent(repo, "bin.dat", { rev: "work", revision: null, maxBytes: 100 })).toMatchObject({ binary: true, text: null });
    expect((await readContent(repo, "nope", { rev: "base", revision: cmp.mergeBase, maxBytes: 10 })).exists).toBe(false);
    expect((await readContent(repo, "nope", { rev: "work", revision: null, maxBytes: 10 })).exists).toBe(false);
    expect((await readContent(repo, "a.txt", { rev: "head", revision: null, maxBytes: 10 })).exists).toBe(false);
  });
});

describe("workdir paths", () => {
  it("rejects traversal, absolute, git internals and escaping links", async () => {
    const { root, repo } = await initRepo();
    expect(normalizeRelative("./src/a/")).toBe("src/a");
    expect(normalizeRelative("")).toBe("");
    for (const bad of ["../x", "/etc/passwd", "a/../../b", ".git/config", "a\\b", "a//b"])
      expect(() => normalizeRelative(bad)).toThrow(UnsafePathError);
    symlinkSync(root, join(repo, "out"));
    await expect(resolveInside(repo, "out/elsewhere.txt")).rejects.toThrow(UnsafePathError);
    expect((await resolveInside(repo, "out/proj/a.txt")).rel).toBe("out/proj/a.txt");
    expect((await resolveInside(repo, "missing/deep.txt")).rel).toBe("missing/deep.txt");
    expect(() => requireFile("", "")).toThrow(UnsafePathError);
  });
});

describe("workdir revert", () => {
  it("restores files to base or head and undoes from a snapshot", async () => {
    const { repo } = await initRepo();
    writeFileSync(join(repo, "a.txt"), edited({ 0: "saved" }));
    await commitAll(repo, "saved");
    writeFileSync(join(repo, "a.txt"), edited({ 0: "pending" }));
    writeFileSync(join(repo, "new.txt"), "n\n");
    const cmp = await comparisonOf(repo, "main");
    const items = [
      { path: "a.txt", from: null },
      { path: "new.txt", from: null },
    ];
    const snap = await createSnapshot(repo, "q1", ["a.txt", "new.txt"]);
    await restoreFiles(repo, cmp.head, items);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(edited({ 0: "saved" }));
    expect(existsSync(join(repo, "new.txt"))).toBe(false);
    await restoreFiles(repo, cmp.mergeBase, [{ path: "a.txt", from: null }]);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(edited({}));
    expect((await undoSnapshot(repo, "q1", snap.id))?.paths).toEqual(["a.txt", "new.txt"]);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(edited({ 0: "pending" }));
    expect(readFileSync(join(repo, "new.txt"), "utf8")).toBe("n\n");
    expect(await undoSnapshot(repo, "q1", snap.id)).toBeNull();
  });

  it("undo removes files that did not exist when the snapshot was taken", async () => {
    const { repo } = await initRepo();
    rmSync(join(repo, "gone.txt"));
    const snap = await createSnapshot(repo, "q2", ["gone.txt"]);
    const cmp = await comparisonOf(repo, "main");
    await restoreFiles(repo, cmp.mergeBase, [{ path: "gone.txt", from: null }]);
    expect(existsSync(join(repo, "gone.txt"))).toBe(true);
    await undoSnapshot(repo, "q2", snap.id);
    expect(existsSync(join(repo, "gone.txt"))).toBe(false);
  });

  it("rejects a different branch in the same directory but allows the original branch to advance", async () => {
    const { root, repo } = await initRepo();
    const alias = join(root, "checkout-alias");
    symlinkSync(repo, alias);
    const file = join(repo, "a.txt");
    writeFileSync(file, "original draft\n");
    const snapshot = await createSnapshot(alias, "q", ["a.txt"]);
    await execa("git", ["restore", "--", "a.txt"], { cwd: repo });
    await execa("git", ["switch", "main"], { cwd: repo });
    writeFileSync(file, "other branch draft\n");
    await expect(undoSnapshot(repo, "q", snapshot.id)).rejects.toMatchObject({ reason: "checkout-mismatch" });
    expect(readFileSync(file, "utf8")).toBe("other branch draft\n");
    expect(await listSnapshots(repo, "q")).toEqual([snapshot]);

    await execa("git", ["restore", "--", "a.txt"], { cwd: repo });
    await execa("git", ["switch", "work"], { cwd: repo });
    await execa("git", [...ID, "commit", "--allow-empty", "-m", "advance work"], { cwd: repo });
    expect(await undoSnapshot(repo, "q", snapshot.id)).toEqual(snapshot);
    expect(readFileSync(file, "utf8")).toBe("original draft\n");
    expect(await listSnapshots(repo, "q")).toEqual([]);
  });

  it("only undoes a detached snapshot at the same detached commit", async () => {
    const { root, repo } = await initRepo();
    const original = (await execa("git", ["rev-parse", "HEAD"], { cwd: repo })).stdout;
    await execa("git", ["switch", "--detach", original], { cwd: repo });
    const file = join(repo, "a.txt");
    writeFileSync(file, "detached draft\n");
    const snapshot = await createSnapshot(repo, "q", ["a.txt"]);
    await execa("git", ["restore", "--", "a.txt"], { cwd: repo });
    const otherWorktree = join(root, "other");
    await execa("git", ["worktree", "add", "--detach", otherWorktree, original], { cwd: repo });
    await expect(undoSnapshot(otherWorktree, "q", snapshot.id)).rejects.toMatchObject({ reason: "checkout-mismatch" });
    await execa("git", ["switch", "work"], { cwd: repo });
    await expect(undoSnapshot(repo, "q", snapshot.id)).rejects.toMatchObject({ reason: "checkout-mismatch" });

    await execa("git", [...ID, "commit", "--allow-empty", "-m", "next commit"], { cwd: repo });
    await execa("git", ["switch", "--detach"], { cwd: repo });
    await expect(undoSnapshot(repo, "q", snapshot.id)).rejects.toMatchObject({ reason: "checkout-mismatch" });
    expect(readFileSync(file, "utf8")).toBe(edited({}));
    expect(await listSnapshots(repo, "q")).toEqual([snapshot]);

    await execa("git", ["switch", "--detach", original], { cwd: repo });
    expect(await undoSnapshot(repo, "q", snapshot.id)).toEqual(snapshot);
    expect(readFileSync(file, "utf8")).toBe("detached draft\n");
  });

  it("reverts a rename back to the old path", async () => {
    const { repo } = await initRepo();
    renameSync(join(repo, "old name.txt"), join(repo, "new name.txt"));
    await commitAll(repo, "rename");
    const cmp = await comparisonOf(repo, "main");
    await restoreFiles(repo, cmp.mergeBase, [{ path: "new name.txt", from: "old name.txt" }]);
    expect(existsSync(join(repo, "old name.txt"))).toBe(true);
    expect(existsSync(join(repo, "new name.txt"))).toBe(false);
  });

  it("reverts one hunk of several and reports stale or conflicting hunks", async () => {
    const { repo } = await initRepo();
    writeFileSync(join(repo, "a.txt"), edited({ 1: "first", 25: "second" }));
    const cmp = await comparisonOf(repo, "main");
    const opts = { ...PATCH, mergeBase: cmp.mergeBase };
    const file = { path: "a.txt", from: null };
    const patch = await readPatch(repo, "a.txt", null, opts);
    expect(patch.hunks).toHaveLength(2);
    const second = patch.hunks[1]?.id ?? "";
    expect(await revertHunks(repo, file, [second], opts)).toEqual({ ok: true });
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(edited({ 1: "first" }));
    expect(await revertHunks(repo, file, [second], opts)).toEqual({ ok: false, reason: "stale", missing: [second] });
    const fresh = await readPatch(repo, "a.txt", null, opts);
    const hunk = fresh.hunks[0];
    writeFileSync(join(repo, "a.txt"), edited({ 1: "first", 2: "moved" }));
    const conflicted = hunk ? await revertHunks(repo, file, [hunk.id], { ...opts, context: 0 }) : null;
    expect(conflicted?.ok).toBe(false);
  });

  it("keeps only the newest snapshots per quest", async () => {
    const { repo } = await initRepo();
    for (let i = 0; i < SNAPSHOT_KEEP + 2; i += 1) await createSnapshot(repo, "q3", ["a.txt"]);
    const list = await listSnapshots(repo, "q3");
    expect(list).toHaveLength(SNAPSHOT_KEEP);
    expect(list[0]?.paths).toEqual(["a.txt"]);
    expect(await listSnapshots(repo, "other")).toEqual([]);
    const first = list[0];
    if (first) await dropSnapshot(repo, "q3", first.id);
    expect(await listSnapshots(repo, "q3")).toHaveLength(SNAPSHOT_KEEP - 1);
  });
});
