import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { type AriseConfig, ConfigSchema } from "@arise/core";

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

export function readYamlFile(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const doc: unknown = parse(readFileSync(file, "utf8"));
  return isPlain(doc) ? doc : {};
}

export function userConfigPath(home: string): string {
  return join(home, "config.yaml");
}

export function projectConfigPath(repoPath: string): string {
  return join(repoPath, ".arise", "config.yaml");
}

export function loadRepoConfig(path: string, home?: string): AriseConfig {
  const user = home === undefined ? {} : readYamlFile(userConfigPath(home));
  return ConfigSchema.parse(deepMerge(user, readYamlFile(projectConfigPath(path))));
}
