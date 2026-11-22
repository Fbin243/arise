import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ConfigProblem,
  type RegistryKind,
  Unsupported,
  checkEntry,
  formatProblem,
  normalizeConfig,
  normalizeEntry,
  parseSource,
  problemAt,
} from "@arise/core";
import { parse, stringify } from "yaml";
import { assertWritable } from "./registry-store.js";

interface Change {
  from: string;
  to: string;
  before: string;
  after: string;
}

export interface MigrationReport {
  paths: string[];
  written: boolean;
  version: 1 | 2;
  unsupported: string[];
}

const KINDS = ["bots", "agents", "pipelines", "cron", "webhooks", "notifiers", "channels", "triggers", "watchers", "guardrails", "actions"];
const CHECKED: readonly string[] = ["agents", "pipelines", "cron", "webhooks", "channels", "triggers", "watchers"];

function mapping(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected a YAML mapping");
  return value as Record<string, unknown>;
}

function targetOf(dir: string, kind: string, name: string): string {
  const targetKind = kind === "bots" ? "agents" : kind;
  return join(dir, targetKind === "notifiers" ? "channels" : targetKind, name);
}

function checkedKind(kind: string): RegistryKind | undefined {
  let target = kind;
  if (kind === "bots") target = "agents";
  else if (kind === "notifiers") target = "channels";
  return CHECKED.includes(target) ? (target as RegistryKind) : undefined;
}

function problemsOf(to: string, kind: string, raw: Record<string, unknown>): ConfigProblem[] {
  const target = checkedKind(kind);
  if (target === undefined) return [];
  const id = to.replace(/^.*\//, "").replace(/\.ya?ml$/, "");
  const { source } = parseSource(to, stringify(raw));
  const checked = checkEntry(target, { ...raw, id }, id, { source, mode: "strict" });
  return checked.ok ? [] : checked.problems;
}

function fileChange(dir: string, kind: string, name: string, report: string[]): Change | undefined {
  const from = join(dir, kind, name);
  const to = targetOf(dir, kind, name);
  if (from !== to && existsSync(to)) throw new Error(`migration would overwrite ${to}`);
  if (kind === "bots" && name.endsWith(".md")) {
    const before = readFileSync(from, "utf8");
    return { from, to, before, after: before };
  }
  if (!/\.ya?ml$/.test(name)) return undefined;
  const before = readFileSync(from, "utf8");
  const { source, problems } = parseSource(from, before);
  if (problems.length > 0) throw new Error(problems.map(formatProblem).join("; "));
  const doc = mapping(source.value);
  try {
    const normalized = normalizeEntry(kind === "bots" ? "agents" : kind, doc);
    report.push(...problemsOf(to, kind, normalized.raw).map(formatProblem));
    if (from !== to || normalized.notes.length > 0) return { from, to, before, after: stringify(normalized.raw) };
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    report.push(formatProblem(problemAt(source, error.path, error.message)));
  }
  return undefined;
}

function configChange(dir: string, mark: boolean, report: string[]): Change | undefined {
  const from = join(dir, "config.yaml");
  const before = existsSync(from) ? readFileSync(from, "utf8") : "";
  let normalized: ReturnType<typeof normalizeConfig>;
  try {
    normalized = normalizeConfig(mapping(parse(before) ?? {}));
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    report.push(`${from}: ${error.message}`);
    return undefined;
  }
  const marked = mark && normalized.raw["configVersion"] !== 2;
  if (normalized.notes.length === 0 && !marked) return undefined;
  const raw = marked ? { configVersion: 2, ...normalized.raw } : normalized.raw;
  return { from, to: from, before, after: stringify(raw) };
}

function changesIn(dir: string, report: string[]): Change[] {
  const changes: Change[] = [];
  for (const kind of KINDS) {
    const root = join(dir, kind);
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const change = fileChange(dir, kind, name, report);
      if (change !== undefined) changes.push(change);
    }
  }
  return changes;
}

function applyChange(change: Change): void {
  mkdirSync(dirname(change.to), { recursive: true });
  if (change.from !== change.to) renameSync(change.from, change.to);
  writeFileSync(change.to, change.after);
}

function rollback(applied: Change[]): void {
  for (const change of applied.reverse()) {
    if (change.before === "" && change.from === change.to) rmSync(change.to);
    else writeFileSync(change.from, change.before);
    if (change.from !== change.to) rmSync(change.to);
  }
}

export function migrateConfig(dir: string, write: boolean): MigrationReport {
  assertWritable(dir);
  const unsupported: string[] = [];
  const files = changesIn(dir, unsupported);
  const config = configChange(dir, unsupported.length === 0, unsupported);
  const changes = config === undefined ? files : [...files, config];
  const version = unsupported.length === 0 ? 2 : 1;
  if (!write) return { paths: changes.map((change) => change.to), written: false, version, unsupported };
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
  return { paths: changes.map((change) => change.to), written: true, version, unsupported };
}
