import { readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { HOME_REGISTRY_DIRECTORIES, isRegistryYaml } from "@arise/core";
import { MANIFEST_FILE } from "../packs/manifest.js";

const directories = new Set<string>([
  ...HOME_REGISTRY_DIRECTORIES,
  "agents",
  "skills",
  "tools",
  "mcps",
  "webhooks",
  "channels",
  "triggers",
  "guardrails",
  "packs",
]);

export interface DiskChange {
  repoId: string | null;
  path: string;
}

export function stamp(path: string): { directory: boolean; identity: string; version: string } | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (stat === undefined) return;
  const identity = `${stat.dev}:${stat.ino}`;
  return { directory: stat.isDirectory(), identity, version: `${identity}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` };
}

function yaml(kind: string, name: string, home: boolean): boolean {
  return home && HOME_REGISTRY_DIRECTORIES.some((directory) => directory === kind)
    ? isRegistryYaml(name)
    : [".yaml", ".yml"].includes(extname(name));
}

export function inputFile(path: string, home: boolean): boolean {
  const [kind = "", name = "", file, version, manifest, ...rest] = path.split("/");
  if (!name) return kind === "config.yaml" || kind === "packs.lock";
  if (kind === "packs") return !!file && !!version && manifest === MANIFEST_FILE && rest.length === 0;
  if (kind === "skills") return file === "SKILL.md" && version === undefined;
  if (!directories.has(kind) || file !== undefined) return false;
  return yaml(kind, name, home) || (kind === "agents" && name.endsWith(".md"));
}

function loadedFile(root: string, path: string): boolean {
  if (!path.startsWith("agents/") || !path.endsWith(".md")) return true;
  const stem = join(root, path.slice(0, -3));
  return [".yaml", ".yml"].some((ext) => stamp(`${stem}${ext}`)?.directory === false);
}

export function inputDirectory(path: string): boolean {
  const [kind = "", ...parts] = path.split("/");
  if (!kind) return true;
  if (!directories.has(kind)) return false;
  if (kind === "packs") return parts.length <= 3 && parts.every((part) => !part.startsWith("."));
  return parts.length === 0 || (kind === "skills" && parts.length === 1);
}

interface Inputs {
  dirs: Map<string, string>;
  versions: Map<string, string>;
  files: Map<string, string>;
}

function scanChildren(root: string, path: string, home: boolean, result: Inputs): void {
  const full = join(root, path);
  const stat = stamp(full);
  if (stat === undefined) return;
  if (stat.directory && inputDirectory(path)) {
    result.dirs.set(full, stat.identity);
    result.versions.set(full, stat.version);
    for (const name of readdirSync(full)) {
      const child = path === "" ? name : `${path}/${name}`;
      if (inputDirectory(child) || inputFile(child, home)) scanChildren(root, child, home, result);
    }
  } else if (!stat.directory && inputFile(path, home) && loadedFile(root, path)) {
    result.files.set(path, stat.version);
  }
}

export function scanInputs(root: string, anchor: string, home: boolean): Inputs {
  const result: Inputs = { dirs: new Map(), versions: new Map(), files: new Map() };
  const parent = stamp(anchor);
  if (parent?.directory) result.dirs.set(anchor, parent.identity);
  scanChildren(root, "", home, result);
  return result;
}

export function entryOf(path: string): { kind: string; id: string } {
  const [kind = "", name = ""] = path.split("/");
  return { kind, id: kind === "skills" ? name : basename(name, extname(name)) };
}
