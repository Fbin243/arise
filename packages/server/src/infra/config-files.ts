import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { type AriseConfig, parseConfigObject } from "@arise/core";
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

export function readYamlFile(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const doc: unknown = parse(readFileSync(file, "utf8"));
  return isPlain(doc) ? doc : {};
}

function readCoreConfig(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const raw: unknown = parse(readFileSync(file, "utf8")) ?? {};
  if (!isPlain(raw)) throw new Error(`${file}: expected a mapping`);
  return withoutPacks(raw);
}

export function userConfigPath(home: string): string {
  return join(home, "config.yaml");
}

export function projectConfigPath(repoPath: string): string {
  return join(repoPath, ".arise", "config.yaml");
}

export function loadConfigFile(file: string): { config: AriseConfig } {
  return parseConfigObject(readCoreConfig(file));
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isTerminal(route: unknown): boolean {
  return isPlain(route) && "else" in route;
}

export function mergeRoutes(user: unknown, project: unknown): unknown[] {
  const [own, shared] = [listOf(project), listOf(user)];
  const closing = own.find(isTerminal) ?? shared.find(isTerminal);
  const open = [...own.filter((route) => !isTerminal(route)), ...shared.filter((route) => !isTerminal(route))];
  return closing === undefined ? open : [...open, closing];
}

export function loadRepoConfig(path: string, home?: string): { config: AriseConfig } {
  const user = home === undefined ? {} : readCoreConfig(userConfigPath(home));
  const project = readCoreConfig(projectConfigPath(path));
  if ("approval" in project) throw new Error("approval policy is user-scoped and cannot be set by a project");
  parseConfigObject(user);
  parseConfigObject(project);
  const merged = deepMerge(user, project);
  const routes = mergeRoutes(user["routes"], project["routes"]);
  return parseConfigObject(routes.length === 0 ? merged : { ...merged, routes });
}
