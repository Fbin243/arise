import { existsSync, readFileSync } from "node:fs";
import type { Registries } from "./load.js";
import type { RegistryKind } from "./schemas/kinds.js";
import { type ConfigProblem, type PathKey, parseSource, problemAt } from "./yaml-source.js";

const LABELS: Record<string, RegistryKind> = {
  pipeline: "pipelines",
  cron: "cron",
  webhook: "webhooks",
  agent: "agents",
  trigger: "triggers",
  watcher: "watchers",
  channel: "channels",
  runtime: "runtimes",
  skill: "skills",
  mcp: "mcps",
  tool: "tools",
};

const SHAPE = /^(pipeline|cron|webhook|agent|trigger|watcher|channel|runtime|skill|mcp|tool) (\S+?)(?: step (\S+?))?: ([\s\S]*)$/;

function pathOf(kind: RegistryKind, stepId: string | undefined, message: string): { path: PathKey[]; message: string } {
  const base = kind === "pipelines" && stepId !== undefined ? ["steps", stepId] : [];
  const withProblem = /^(with(?:\.triggers\.\d+\.then\.with)?|watch.with|then(?:\.\d+)?\.with) ([^:]*): ([\s\S]*)$/.exec(message);
  if (withProblem === null) return { path: base, message };
  const inner = (withProblem[2] ?? "").trim();
  const sub = inner === "" || inner === "(root)" ? [] : inner.split(".");
  const prefix = withProblem[1] === "watch.with" ? "with.watch.with" : (withProblem[1] ?? "with");
  return { path: [...base, ...prefix.split("."), ...sub], message };
}

export function locateProblems(problems: readonly string[], registries: Registries): ConfigProblem[] {
  return problems.map((text) => {
    const m = SHAPE.exec(text);
    const kind = m === null ? undefined : LABELS[m[1] ?? ""];
    const entry = kind === undefined ? undefined : registries[kind].get(m?.[2] ?? "");
    if (m === null || kind === undefined || entry === undefined || !existsSync(entry.path)) {
      return { file: "", line: 0, col: 0, path: "", message: text };
    }
    const { source } = parseSource(entry.path, readFileSync(entry.path, "utf8"));
    const where = pathOf(kind, m[3], m[4] ?? "");
    return problemAt(source, where.path, where.message);
  });
}
