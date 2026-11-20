import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { normalizeConfig, normalizeEntry } from "@arise/core";
import { parse, stringify } from "yaml";
import { assertWritable } from "./registry-store.js";

interface Change {
  from: string;
  to: string;
  before: string;
  after: string;
}

function mapping(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected a YAML mapping");
  return value as Record<string, unknown>;
}

function targetOf(dir: string, kind: string, name: string): string {
  const targetKind = kind === "bots" ? "agents" : kind;
  return join(dir, targetKind === "notifiers" ? "channels" : targetKind, name);
}

function fileChange(dir: string, kind: string, name: string): Change | undefined {
  const from = join(dir, kind, name);
  const to = targetOf(dir, kind, name);
  if (from !== to && existsSync(to)) throw new Error(`migration would overwrite ${to}`);
  if (kind === "bots" && name.endsWith(".md")) {
    const before = readFileSync(from, "utf8");
    return { from, to, before, after: before };
  }
  if (!/\.ya?ml$/.test(name)) return undefined;
  const before = readFileSync(from, "utf8");
  const normalized = normalizeEntry(kind === "bots" ? "agents" : kind, mapping(parse(before)));
  if (from !== to || normalized.notes.length > 0) return { from, to, before, after: stringify(normalized.raw) };
  return undefined;
}

function configChange(dir: string): Change | undefined {
  const from = join(dir, "config.yaml");
  if (!existsSync(from)) return undefined;
  const before = readFileSync(from, "utf8");
  const normalized = normalizeConfig(mapping(parse(before) ?? {}));
  return normalized.notes.length === 0 ? undefined : { from, to: from, before, after: stringify(normalized.raw) };
}

function refuseWatchers(dir: string): void {
  const watchers = join(dir, "watchers");
  if (existsSync(watchers) && readdirSync(watchers).some((name) => /\.ya?ml$/.test(name))) {
    throw new Error("watchers/ is no longer loaded; move monitor definitions to cron/ with then: { uses: script } before migrating");
  }
}

function changesIn(dir: string): Change[] {
  const changes: Change[] = [];
  for (const kind of ["bots", "agents", "pipelines", "cron", "webhooks", "notifiers", "channels"]) {
    const root = join(dir, kind);
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const change = fileChange(dir, kind, name);
      if (change !== undefined) changes.push(change);
    }
  }
  refuseWatchers(dir);
  const config = configChange(dir);
  return config === undefined ? changes : [...changes, config];
}

function applyChange(change: Change): void {
  mkdirSync(dirname(change.to), { recursive: true });
  if (change.from !== change.to) renameSync(change.from, change.to);
  writeFileSync(change.to, change.after);
}

function rollback(applied: Change[]): void {
  for (const change of applied.reverse()) {
    writeFileSync(change.from, change.before);
    if (change.from !== change.to) rmSync(change.to);
  }
}

export function migrateConfig(dir: string, write: boolean): { paths: string[]; written: boolean } {
  assertWritable(dir);
  const changes = changesIn(dir);
  if (!write) return { paths: changes.map((change) => change.to), written: false };
  const applied: Change[] = [];
  try {
    for (const change of changes) {
      applyChange(change);
      applied.push(change);
    }
  } catch (error) {
    rollback(applied);
    throw error;
  }
  return { paths: changes.map((change) => change.to), written: true };
}
