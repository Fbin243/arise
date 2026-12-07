import { resolve } from "node:path";
import type { Module } from "@arise/sdk";
import { code } from "./code/index.js";
import { doctor } from "./doctor/module.js";
import { repo } from "./git/module.js";
import { lazyClientFactory } from "./github/client.js";
import { createGithubModule, githubService } from "./github/index.js";
import type { ClientFactory } from "./github/types.js";
import { router } from "./router/index.js";
import { telegram, telegramService } from "./telegram/index.js";
import type { BuiltinService } from "./service.js";

export const ASSETS_DIR = resolve(import.meta.dir, "../assets");

export interface Builtin {
  def: Module;
  assets: string;
  service?: BuiltinService;
}

export function builtinModules(github: ClientFactory = lazyClientFactory(), assetsDir: string = ASSETS_DIR): Builtin[] {
  return [
    { def: router, assets: resolve(assetsDir, "router") },
    { def: repo, assets: "" },
    { def: code, assets: resolve(assetsDir, "code") },
    { def: doctor, assets: "" },
    { def: createGithubModule(github), assets: resolve(assetsDir, "github"), service: githubService(github) },
    { def: telegram, assets: "", service: telegramService },
  ];
}

export { type ChatBackend, createChatBackend, createHttpAccounts } from "./telegram/backend.js";
export { type TelegramClient, setupTelegram } from "./telegram/setup.js";
export { type WorktreeListItem, formatWorktreeList } from "./telegram/worktree-format.js";
export { AUTO_BASE } from "./git/base.js";
export { branchComparison, exportPatch, PatchLimitError, resolveRevision, revisionChanges, revisionPatch } from "./git/workdir-history.js";
export { createGitRepo } from "./git/repo.js";
export { planWorktreeSwitch, resolveWorktree, type WorktreeSwitchInput, type WorktreeSwitchPlan } from "./git/switch.js";
export type { AgentCall, AgentLink, GitRepo, RepoDir } from "./git/types.js";
export { comparisonOf, isGitWorkdir, listChanges, type Comparison } from "./git/workdir-changes.js";
export { UnsafePathError, requireFile, resolveInside } from "./git/workdir-paths.js";
export { listEntries, readContent, readPatch } from "./git/workdir-read.js";
export { type HunkRevert, type RestorePath, affectedPaths, restoreFiles, revertHunks, splitByPresence } from "./git/workdir-restore.js";
export { createSnapshot, dropSnapshot, listSnapshots, SnapshotCheckoutError, undoSnapshot } from "./git/workdir-snapshot.js";
export type {
  ChangeKind,
  ChangeState,
  ContentRev,
  DiffHunk,
  DiffLine,
  FileChange,
  FileContent,
  FilePatch,
  RevertTarget,
  SnapshotInfo,
  TreeEntry,
  WorkdirChanges,
} from "./git/workdir-types.js";
export type { BuiltinService, ServiceHandle } from "./service.js";
export { resolveGithubToken } from "./github/token.js";
export { DoctorConfigSchema } from "./doctor/config.js";
export { parsePlanReply } from "./code/plan-protocol.js";
