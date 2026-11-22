import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { type AriseConfig, normalizeConfig, parseConfigObject } from "@arise/core";
import { withoutPacks } from "../packs/settings.js";

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const prev = out[k];
    out[k] = isPlain(prev) && isPlain(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

function parseNotes(raw: Record<string, unknown>): { raw: Record<string, unknown>; notes: string[] } {
  return normalizeConfig(raw);
}

export function readYamlFile(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const doc: unknown = parse(readFileSync(file, "utf8"));
  return isPlain(doc) ? doc : {};
}

function readCoreConfig(file: string): Record<string, unknown> {
  return withoutPacks(readYamlFile(file));
}

export function userConfigPath(home: string): string {
  return join(home, "config.yaml");
}

export function projectConfigPath(repoPath: string): string {
  return join(repoPath, ".arise", "config.yaml");
}

export function loadConfigFile(file: string): { config: AriseConfig; notes: string[] } {
  return parseConfigObject(readCoreConfig(file));
}

export function loadRepoConfig(path: string, home?: string): { config: AriseConfig; notes: string[] } {
  const user = home === undefined ? { raw: {}, notes: [] } : parseNotes(readCoreConfig(userConfigPath(home)));
  const project = parseNotes(readCoreConfig(projectConfigPath(path)));
  const merged = parseConfigObject(deepMerge(user.raw, project.raw));
  return { config: merged.config, notes: [...new Set([...user.notes, ...project.notes])] };
}
