import { resolve } from "node:path";
import type { Integration } from "@arise/sdk";
import { integration as code } from "./code/index.js";
import { lazyClientFactory } from "./github/client.js";
import { createGithubIntegration } from "./github/index.js";
import type { ClientFactory } from "./github/types.js";
import { integration as intake } from "./intake/index.js";
import { integration as telegram } from "./telegram/index.js";

export const ASSETS_DIR = resolve(import.meta.dir, "../assets");

export interface Builtin {
  def: Integration;
  assets: string;
}

export function builtinIntegrations(github: ClientFactory = lazyClientFactory()): Builtin[] {
  return [
    { def: intake, assets: resolve(ASSETS_DIR, "intake") },
    { def: code, assets: resolve(ASSETS_DIR, "code") },
    { def: createGithubIntegration(github), assets: resolve(ASSETS_DIR, "github") },
    { def: telegram, assets: "" },
  ];
}
