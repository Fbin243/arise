import { resolve } from "node:path";
import type { Module } from "@arise/sdk";
import { code } from "./code/index.js";
import { lazyClientFactory } from "./github/client.js";
import { createGithubModule } from "./github/index.js";
import type { ClientFactory } from "./github/types.js";
import { intake } from "./intake/index.js";
import { telegram } from "./telegram/index.js";

export const ASSETS_DIR = resolve(import.meta.dir, "../assets");

export interface Builtin {
  def: Module;
  assets: string;
}

export function builtinModules(github: ClientFactory = lazyClientFactory()): Builtin[] {
  return [
    { def: intake, assets: resolve(ASSETS_DIR, "intake") },
    { def: code, assets: resolve(ASSETS_DIR, "code") },
    { def: createGithubModule(github), assets: resolve(ASSETS_DIR, "github") },
    { def: telegram, assets: "" },
  ];
}

export { type WorktreeListItem, formatWorktreeList } from "./telegram/worktree-format.js";
