import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { z } from "zod";
import { ConfigSchema } from "@arise/core";
import { loadConfigFile, loadRepoConfig, projectConfigPath, readYamlFile, userConfigPath } from "../infra/config-files.js";
import type { QuestService } from "./quest-service.js";
import { type AppEnv, parseEnv } from "./env.js";
import { HttpError, type Target, assertWritable } from "./registry-store.js";
import { PACKS_KEY, withoutPacks } from "../packs/settings.js";

export function configJsonSchema(): unknown {
  return z.toJSONSchema(ConfigSchema, { io: "input", unrepresentable: "any" });
}

export function configPathOf(t: Target): string {
  if (t.scope === "project") {
    if (t.repo === undefined) throw new HttpError(400, "scope=project needs repo");
    return projectConfigPath(t.repo.path);
  }
  return userConfigPath(t.dir);
}

export const missingConfigRevision = "missing";

export function configSnapshot(path: string) {
  try {
    const bytes = readFileSync(path);
    return { exists: true, raw: bytes.toString("utf8"), revision: createHash("sha256").update(bytes).digest("hex") };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    return { exists: false, raw: "", revision: missingConfigRevision };
  }
}

export function readConfig(engine: QuestService, t: Target) {
  const path = configPathOf(t);
  const view = { scope: t.scope, repo: t.repo?.id ?? null, path, ...configSnapshot(path) };
  const effective = t.repo?.config ?? engine.config.baseConfig;
  try {
    if (t.repo === undefined) loadConfigFile(path);
    else loadRepoConfig(t.repo.path, engine.home ?? undefined);
    return { ...view, value: readYamlFile(path), effective, problems: [] };
  } catch (error) {
    return { ...view, value: {}, effective, problems: [error instanceof Error ? error.message : String(error)] };
  }
}

export function writeConfig(engine: QuestService, t: Target, value: unknown): { path: string; reloadProblems: string[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "value must be an object");
  const parsed = ConfigSchema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(
      422,
      "config validation failed",
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`),
    );
  }
  const path = configPathOf(t);
  assertWritable(path);
  const kept = Object.fromEntries(Object.entries(readYamlFile(path)).filter(([key]) => key === PACKS_KEY));
  const next = { ...value, ...kept };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Object.keys(next).length === 0 ? "" : stringify(next));
  return { path, reloadProblems: engine.reloadAll() };
}

export const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function envPath(home: string): string {
  return join(home, ".env");
}

export function redact(value: string): string {
  if (value.length <= 8) return "•".repeat(Math.max(value.length, 4));
  return `${value.slice(0, 2)}…${value.slice(-2)}`;
}

export function listKeys(home: string): { name: string; redacted: string; length: number }[] {
  const file = envPath(home);
  const vars = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return Object.entries(vars)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => ({ name, redacted: redact(value), length: value.length }));
}

function quote(value: string): string {
  return /^[A-Za-z0-9_./:@+-]*$/.test(value) ? value : JSON.stringify(value);
}

export function setKey(home: string, env: AppEnv, name: string, value: string | null): boolean {
  if (!KEY_NAME.test(name)) throw new HttpError(400, `bad key name ${name}`);
  if (value !== null && /[\r\n]/.test(value)) throw new HttpError(400, "value must be a single line");
  const file = envPath(home);
  assertWritable(file);
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const match = (l: string) => {
    const t = l.trim();
    return !t.startsWith("#") && t.slice(0, t.indexOf("=")).trim() === name && t.includes("=");
  };
  const found = lines.some(match);
  const kept = lines.filter((l) => !match(l));
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
  if (value !== null) kept.push(`${name}=${quote(value)}`);
  mkdirSync(home, { recursive: true });
  writeFileSync(file, kept.length === 0 ? "" : `${kept.join("\n")}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  env.set(name, value);
  return found;
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function dropPackEnabled(t: Target, packId: string): void {
  const path = configPathOf(t);
  const doc = readYamlFile(path);
  const packs = recordOf(doc[PACKS_KEY]);
  const entry = recordOf(packs[packId]);
  if (!("enabled" in entry)) return;
  assertWritable(path);
  const rest = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "enabled"));
  const kept = Object.fromEntries(Object.entries(packs).filter(([key]) => key !== packId));
  const nextPacks = Object.keys(rest).length === 0 ? kept : { ...kept, [packId]: rest };
  writeFileSync(path, stringify({ ...withoutPacks(doc), [PACKS_KEY]: nextPacks }));
}

export function updateIntegrationConfig(
  t: Target,
  id: string,
  update: (current: Record<string, unknown>) => Record<string, unknown>,
): void {
  const path = configPathOf(t);
  assertWritable(path);
  const doc = readYamlFile(path);
  ConfigSchema.parse(withoutPacks(doc));
  const all = recordOf(doc["modules"]);
  const next = { ...doc, modules: { ...all, [id]: update(recordOf(all[id])) } };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stringify(next));
}
