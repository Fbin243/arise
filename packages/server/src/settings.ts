import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { zodToJsonSchema } from "zod-to-json-schema";
import { ConfigSchema } from "@arise/core";
import { loadRepoConfig, projectConfigPath, readYamlFile, userConfigPath } from "./config-files.js";
import type { Engine } from "./engine.js";
import { parseEnv } from "./paths.js";
import { HttpError, type Target, assertWritable } from "./registry-store.js";

export function configJsonSchema(): unknown {
  return zodToJsonSchema(ConfigSchema, { $refStrategy: "none" });
}

export function configPathOf(t: Target): string {
  if (t.scope === "project") {
    if (t.repo === undefined) throw new HttpError(400, "scope=project needs repo");
    return projectConfigPath(t.repo.path);
  }
  return userConfigPath(t.dir);
}

export function readConfig(engine: Engine, t: Target) {
  const path = configPathOf(t);
  const value = readYamlFile(path);
  const effective =
    t.repo === undefined ? ConfigSchema.parse(readYamlFile(userConfigPath(t.dir))) : loadRepoConfig(t.repo.path, engine.home ?? undefined);
  return { scope: t.scope, repo: t.repo?.id ?? null, path, exists: existsSync(path), value, effective };
}

const SCHEMA_KEYS = new Set(Object.keys(ConfigSchema.shape));

export function writeConfig(engine: Engine, t: Target, value: unknown): { path: string; reloadProblems: string[] } {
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
  const kept = Object.fromEntries(Object.entries(readYamlFile(path)).filter(([k]) => !SCHEMA_KEYS.has(k)));
  const next = { ...(value as Record<string, unknown>), ...kept };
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

export function setKey(home: string, name: string, value: string | null): boolean {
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
  if (value === null) delete process.env[name];
  else process.env[name] = value;
  return found;
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function updateIntegrationConfig(
  t: Target,
  id: string,
  update: (current: Record<string, unknown>) => Record<string, unknown>,
): void {
  const path = configPathOf(t);
  assertWritable(path);
  const { extensions, ...doc } = readYamlFile(path);
  const legacy = recordOf(extensions);
  const all = recordOf(doc.integrations);
  const cur = { ...recordOf(legacy[id]), ...recordOf(all[id]) };
  const { [id]: _moved, ...restLegacy } = legacy;
  const next = {
    ...doc,
    ...(Object.keys(restLegacy).length === 0 ? {} : { extensions: restLegacy }),
    integrations: { ...all, [id]: update(cur) },
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stringify(next));
}
