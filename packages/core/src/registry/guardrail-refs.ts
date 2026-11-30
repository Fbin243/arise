import type { Registries } from "./load.js";
import { readGuardrail } from "./concept-file.js";
import { formatProblem } from "./yaml-source.js";

export type GuardrailLookup = (id: string) => string | undefined;

export interface GuardrailRefInput {
  configIds: readonly string[];
  softConfig: boolean;
  r: Registries;
}

export interface GuardrailRefReport {
  problems: string[];
  warnings: string[];
}

interface Source {
  where: string;
  ids: readonly string[];
  soft: boolean;
}

function sourcesOf(input: GuardrailRefInput): Source[] {
  const { r } = input;
  const pipelines = [...r.pipelines.values()]
    .filter((e) => e.enabled)
    .map((e) => ({ where: `pipeline ${e.id}`, ids: e.value.guardrails, soft: false }));
  const agents = [...r.agents.values()]
    .filter((e) => e.enabled)
    .map((e) => ({ where: `agent ${e.id}`, ids: e.value.guardrails, soft: false }));
  return [{ where: "config", ids: input.configIds, soft: input.softConfig }, ...pipelines, ...agents];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function inspect(id: string, lookup: GuardrailLookup): { problem?: string; warning?: string } {
  try {
    const path = lookup(id);
    if (path === undefined) return { problem: `unknown guardrail "${id}"` };
    const read = readGuardrail(path);
    if (!read.ok) return { problem: `invalid guardrail "${id}": ${read.problems.map(formatProblem).join("; ")}` };
    return read.value.enabled ? {} : { warning: `guardrail "${id}" is disabled and is skipped` };
  } catch (error) {
    return { problem: `guardrail "${id}": ${messageOf(error)}` };
  }
}

export function guardrailRefReport(input: GuardrailRefInput, lookup: GuardrailLookup): GuardrailRefReport {
  const report: GuardrailRefReport = { problems: [], warnings: [] };
  const seen = new Map<string, ReturnType<typeof inspect>>();
  for (const source of sourcesOf(input)) {
    for (const id of new Set(source.ids)) {
      const found = seen.get(id) ?? inspect(id, lookup);
      seen.set(id, found);
      if (found.problem !== undefined) (source.soft ? report.warnings : report.problems).push(`${source.where}: ${found.problem}`);
      if (found.warning !== undefined) report.warnings.push(`${source.where}: ${found.warning}`);
    }
  }
  return report;
}
