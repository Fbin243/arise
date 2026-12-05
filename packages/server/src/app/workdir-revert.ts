import {
  affectedPaths,
  createSnapshot,
  dropSnapshot,
  listSnapshots,
  type RestorePath,
  type RevertTarget,
  restoreFiles,
  revertHunks,
  SnapshotCheckoutError,
  type SnapshotInfo,
  splitByPresence,
  undoSnapshot,
} from "@arise/builtins";
import { parsePause } from "@arise/core";
import { ignoreFailure } from "@arise/sdk/ports";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";
import { gitWorkdir, safeFile } from "./workdir-view.js";

export interface RevertRequest {
  files: { path: string; from?: string | null | undefined }[];
  to: RevertTarget;
  hunks?: string[] | undefined;
  context?: number | undefined;
  notify?: boolean | undefined;
  confirm?: boolean | undefined;
}

export type RevertOutcome =
  | { kind: "done"; snapshot: string; paths: string[] }
  | { kind: "busy" }
  | { kind: "confirm"; deletes: string[] }
  | { kind: "stale"; missing: string[] }
  | { kind: "conflict"; message: string };

type GitWorkdir = Awaited<ReturnType<typeof gitWorkdir>>;

export function questBusy(engine: QuestService, questId: string): boolean {
  const q = engine.store.quests.must(questId);
  if (q.terminated !== 0 || q.completed !== 0) return false;
  return q.activity === "active" && parsePause(engine.store.stepState.pause(questId)) === undefined;
}

function questOpen(engine: QuestService, questId: string): boolean {
  const q = engine.store.quests.must(questId);
  return q.terminated === 0 && q.completed === 0;
}

function safeItems(dir: string, files: RevertRequest["files"]): Promise<RestorePath[]> {
  if (files.length === 0) throw new HttpError(400, "files must not be empty");
  return Promise.all(files.map(async (f) => ({ path: await safeFile(dir, f.path), from: f.from ? await safeFile(dir, f.from) : null })));
}

function revisionOf(w: GitWorkdir, to: RevertTarget): string | null {
  return to === "head" ? w.cmp.head : w.cmp.mergeBase;
}

async function pendingDeletes(w: GitWorkdir, to: RevertTarget, items: RestorePath[]): Promise<string[]> {
  const { absent } = await splitByPresence(w.dir, revisionOf(w, to), affectedPaths(items));
  return absent.filter((p) => existsSync(join(w.dir, p)));
}

function describe(paths: string[], to: RevertTarget, hunks: number): string {
  const what = hunks > 0 ? `${hunks} hunk(s) of ${paths.join(", ")}` : paths.join(", ");
  return `restored ${what} to ${to === "head" ? "the last saved state" : "the base"}`;
}

async function notifyAgent(engine: QuestService, questId: string, summary: string): Promise<void> {
  if (!questOpen(engine, questId)) return;
  const text = `A human ${summary} in your working directory. Re-read these files before you continue and do not reapply the removed changes.`;
  await ignoreFailure(engine.commands.message(questId, text), (message) => {
    engine.life.event(questId, "workdir.notify", message);
  });
}

async function applyHunks(w: GitWorkdir, item: RestorePath, req: RevertRequest): Promise<RevertOutcome> {
  if (req.to !== "base") throw new HttpError(400, "hunks can only be restored to the base");
  const hunks = req.hunks ?? [];
  const snapshot = await createSnapshot(w.dir, w.questId, affectedPaths([item]));
  const opts = { mergeBase: w.cmp.mergeBase, context: req.context ?? 3, ignoreWhitespace: false, maxLines: Number.POSITIVE_INFINITY };
  const result = await revertHunks(w.dir, item, hunks, opts);
  if (result.ok) return { kind: "done", snapshot: snapshot.id, paths: [item.path] };
  await dropSnapshot(w.dir, w.questId, snapshot.id);
  if (result.reason === "stale") return { kind: "stale", missing: result.missing };
  return { kind: "conflict", message: result.message };
}

async function applyFiles(w: GitWorkdir, items: RestorePath[], req: RevertRequest): Promise<RevertOutcome> {
  const deletes = await pendingDeletes(w, req.to, items);
  if (deletes.length > 0 && req.confirm !== true) return { kind: "confirm", deletes };
  const snapshot = await createSnapshot(w.dir, w.questId, affectedPaths(items));
  const paths = await restoreFiles(w.dir, revisionOf(w, req.to), items);
  return { kind: "done", snapshot: snapshot.id, paths };
}

export async function revertWorkdir(engine: QuestService, questId: string, req: RevertRequest): Promise<RevertOutcome> {
  const w = await gitWorkdir(engine, questId);
  if (questBusy(engine, questId)) return { kind: "busy" };
  const items = await safeItems(w.dir, req.files);
  const hunks = req.hunks ?? [];
  if (hunks.length > 0 && items.length !== 1) throw new HttpError(400, "hunks require exactly one file");
  const [first] = items;
  const outcome = hunks.length > 0 && first ? await applyHunks(w, first, req) : await applyFiles(w, items, req);
  if (outcome.kind !== "done") return outcome;
  const summary = describe(outcome.paths, req.to, hunks.length);
  engine.life.event(questId, "workdir.restored", `${summary} (snapshot ${outcome.snapshot})`);
  if (req.notify === true) await notifyAgent(engine, questId, summary);
  return outcome;
}

export type UndoOutcome = { kind: "done"; snapshot: SnapshotInfo } | { kind: "busy" } | { kind: "conflict"; message: string };

function undoConflict(error: SnapshotCheckoutError, questId: string, id: string): UndoOutcome {
  if (error.reason === "unknown-origin") {
    return {
      kind: "conflict",
      message: `The original checkout for this restore point cannot be verified. Recover its contents manually from Git ref refs/arise/snapshots/${questId}/${id}.`,
    };
  }
  return { kind: "conflict", message: "Switch back to the original worktree and branch (or detached commit), then retry Undo." };
}

export async function undoWorkdir(engine: QuestService, questId: string, id: string, notify: boolean): Promise<UndoOutcome> {
  const w = await gitWorkdir(engine, questId);
  if (questBusy(engine, questId)) return { kind: "busy" };
  let snapshot: SnapshotInfo | null;
  try {
    snapshot = await undoSnapshot(w.dir, questId, id);
  } catch (error) {
    if (error instanceof SnapshotCheckoutError) return undoConflict(error, questId, id);
    throw error;
  }
  if (snapshot === null) throw new HttpError(404, "snapshot not found");
  const summary = `undid a restore of ${snapshot.paths.join(", ")}`;
  engine.life.event(questId, "workdir.undo", `${summary} (snapshot ${id})`);
  if (notify) await notifyAgent(engine, questId, summary);
  return { kind: "done", snapshot };
}

export async function workdirSnapshots(engine: QuestService, questId: string): Promise<SnapshotInfo[]> {
  const w = await gitWorkdir(engine, questId);
  return listSnapshots(w.dir, questId);
}
