import { realpathSync } from "node:fs";
import { sep } from "node:path";
import type { ScriptPort, ScriptRunArgs } from "@arise/sdk/ports";
import type { LoadedPack } from "./discover.js";
import { isRecord } from "./entries.js";

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function owner(path: string, packs: readonly LoadedPack[]): LoadedPack | undefined {
  const target = real(path);
  return packs.find((pack) => {
    const root = real(pack.dir);
    return target === root || target.startsWith(`${root}${sep}`);
  });
}

export function packEnv(pack: LoadedPack): Record<string, string> {
  return {
    ARISE_PACK_ID: pack.id,
    ARISE_PACK_VERSION: pack.version,
    ARISE_PACK_DIR: pack.dir,
    ARISE_PACK_CONFIG: JSON.stringify(pack.config),
  };
}

export function withPackEnv(args: ScriptRunArgs, packs: readonly LoadedPack[]): ScriptRunArgs {
  const found = owner(args.path, packs);
  return found === undefined ? args : { ...args, env: { ...args.env, ...packEnv(found) } };
}

export function scriptQuestId(input: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const quest = value["quest"];
  if (isRecord(quest) && typeof quest["id"] === "string") return quest["id"];
  for (const key of ["event", "instance"]) {
    const record = value[key];
    if (isRecord(record) && typeof record["questId"] === "string") return record["questId"];
  }
  return typeof value["questId"] === "string" ? value["questId"] : undefined;
}

export function packScriptPort(base: ScriptPort, packs: (args: ScriptRunArgs) => readonly LoadedPack[]): ScriptPort {
  return { run: (args) => base.run(withPackEnv(args, packs(args))) };
}
