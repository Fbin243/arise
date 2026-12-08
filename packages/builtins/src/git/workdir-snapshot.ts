import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runManagedCommand } from "@arise/sdk";
import { git } from "./exec.js";
import { removePaths, splitByPresence } from "./workdir-restore.js";
import type { SnapshotInfo } from "./workdir-types.js";

const PREFIX = "refs/arise/snapshots";
const IDENTITY = ["-c", "user.name=arise", "-c", "user.email=arise@localhost"];
export const SNAPSHOT_KEEP = 20;

interface Checkout {
  worktree: string;
  revision: string;
}

export class SnapshotCheckoutError extends Error {
  constructor(readonly reason: "unknown-origin" | "checkout-mismatch") {
    super(reason);
  }
}

function refOf(questId: string, id: string): string {
  return `${PREFIX}/${questId}/${id}`;
}

function withIndex(dir: string, index: string) {
  return (args: string[]) => runManagedCommand(["git", ...args], { cwd: dir, env: { GIT_INDEX_FILE: index }, extendEnv: true });
}

async function headOf(dir: string): Promise<string | null> {
  const r = await git(dir, ["rev-parse", "--verify", "--quiet", "HEAD"], false);
  return r.exitCode === 0 ? r.stdout.trim() : null;
}

async function checkoutOf(dir: string): Promise<Checkout> {
  const worktree = await realpath(dir);
  const branch = await git(worktree, ["symbolic-ref", "--quiet", "HEAD"], false);
  if (branch.exitCode === 0) return { worktree, revision: branch.stdout };
  if (branch.exitCode === 1) return { worktree, revision: (await git(worktree, ["rev-parse", "--verify", "HEAD"])).stdout };
  throw new Error(`Could not identify Git checkout: ${branch.stderr}`);
}

async function snapshotTree(dir: string, head: string | null, paths: string[]): Promise<string> {
  const index = join(tmpdir(), `arise-index-${randomUUID()}`);
  const run = withIndex(dir, index);
  try {
    await run(head === null ? ["read-tree", "--empty"] : ["read-tree", head]);
    const onDisk = paths.filter((p) => existsSync(join(dir, p)));
    const gone = paths.filter((p) => !existsSync(join(dir, p)));
    if (onDisk.length > 0) await run(["add", "-A", "-f", "--", ...onDisk]);
    if (gone.length > 0) await run(["rm", "--cached", "-q", "-r", "--ignore-unmatch", "--", ...gone]);
    return (await run(["write-tree"])).stdout.trim();
  } finally {
    await rm(index, { force: true });
  }
}

function parseMetadata(subject: string): { paths: string[]; checkout: Checkout | null } {
  const parsed: unknown = JSON.parse(subject);
  if (typeof parsed === "object" && parsed !== null && "paths" in parsed) {
    const checkout =
      "version" in parsed &&
      parsed.version === 1 &&
      "worktree" in parsed &&
      typeof parsed.worktree === "string" &&
      "revision" in parsed &&
      typeof parsed.revision === "string"
        ? { worktree: parsed.worktree, revision: parsed.revision }
        : null;
    return { checkout, paths: snapshotPaths(parsed.paths) };
  }
  return { checkout: null, paths: snapshotPaths(parsed) };
}

function snapshotPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((path): path is string => typeof path === "string") : [];
}

async function snapshotRecords(dir: string, questId: string) {
  const format = "%(refname:lstrip=4)%00%(contents:subject)";
  const out = await git(dir, ["for-each-ref", "--sort=refname", `--format=${format}`, `${PREFIX}/${questId}/`]);
  return out.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [id = "", subject = ""] = line.split("\0");
      const { paths, checkout } = parseMetadata(subject);
      return { snapshot: { id, at: Number(id.split("-")[0]), paths }, checkout };
    });
}

export async function listSnapshots(dir: string, questId: string): Promise<SnapshotInfo[]> {
  return (await snapshotRecords(dir, questId)).map((record) => record.snapshot);
}

async function prune(dir: string, questId: string): Promise<void> {
  const all = await listSnapshots(dir, questId);
  const stale = all.slice(0, Math.max(0, all.length - SNAPSHOT_KEEP));
  for (const s of stale) await git(dir, ["update-ref", "-d", refOf(questId, s.id)]);
}

export async function createSnapshot(dir: string, questId: string, paths: string[]): Promise<SnapshotInfo> {
  const checkout = await checkoutOf(dir);
  const head = await headOf(dir);
  const tree = await snapshotTree(dir, head, paths);
  const parents = head === null ? [] : ["-p", head];
  const metadata = JSON.stringify({ version: 1, paths, ...checkout });
  const commit = await git(dir, [...IDENTITY, "commit-tree", tree, ...parents, "-m", metadata]);
  const at = Date.now();
  const id = `${String(at).padStart(14, "0")}-${randomUUID().slice(0, 8)}`;
  await git(dir, ["update-ref", refOf(questId, id), commit.stdout.trim()]);
  await prune(dir, questId);
  return { id, at, paths };
}

export async function dropSnapshot(dir: string, questId: string, id: string): Promise<void> {
  await git(dir, ["update-ref", "-d", refOf(questId, id)]);
}

export async function undoSnapshot(dir: string, questId: string, id: string): Promise<SnapshotInfo | null> {
  const found = (await snapshotRecords(dir, questId)).find((record) => record.snapshot.id === id);
  if (!found) return null;
  if (found.checkout === null) throw new SnapshotCheckoutError("unknown-origin");
  const current = await checkoutOf(dir);
  if (current.worktree !== found.checkout.worktree || current.revision !== found.checkout.revision) {
    throw new SnapshotCheckoutError("checkout-mismatch");
  }
  const ref = refOf(questId, id);
  const { worktree } = current;
  const { present, absent } = await splitByPresence(worktree, ref, found.snapshot.paths);
  if (present.length > 0) await git(worktree, ["restore", `--source=${ref}`, "--worktree", "--", ...present]);
  await removePaths(worktree, absent);
  await git(worktree, ["update-ref", "-d", ref]);
  return found.snapshot;
}
