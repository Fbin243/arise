import { isDeepStrictEqual } from "node:util";
import type { QuestService } from "../app/quest-service.js";
import { isRecord } from "./entries.js";
import type { QuestExpect, RequestExpect, Scenario, StateExpect } from "./scenario.js";

export interface Recorded {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Expectation {
  scenario: Scenario;
  engine: QuestService;
  services: Map<string, Recorded[]>;
  prompts: Map<string, string[]>;
}

export function subset(expected: unknown, actual: unknown): boolean {
  if (isRecord(expected)) return isRecord(actual) && Object.entries(expected).every(([key, value]) => subset(value, actual[key]));
  return isDeepStrictEqual(expected, actual);
}

interface QuestRef {
  engine: QuestService;
  id: string;
  label: string;
}

function stateFailures(ref: QuestRef, expected: QuestExpect): string[] {
  const quest = ref.engine.store.quests.must(ref.id);
  const registry = ref.engine.config.base.pipeline.registries.pipelines;
  const canonical = registry.get(expected.pipeline)?.id ?? expected.pipeline;
  const out: string[] = [];
  if (quest.pipeline !== canonical) out.push(`${ref.label}: ran pipeline ${quest.pipeline}`);
  if (expected.completed !== undefined && (quest.completed === 1) !== expected.completed) {
    out.push(`${ref.label}: completed is ${String(quest.completed === 1)}`);
  }
  if (expected.blocked !== undefined && (quest.needs_human === 1) !== expected.blocked) {
    out.push(`${ref.label}: blocked is ${String(quest.needs_human === 1)}`);
  }
  return out;
}

function stepFailures(ref: QuestRef, wanted: Record<string, string>): string[] {
  const { store } = ref.engine;
  const rows = store.steps.list(ref.id);
  const states = Object.fromEntries(rows.map((s) => [s.step_id, store.stepState.state(ref.id, s.step_id) ?? s.status]));
  return Object.entries(wanted).flatMap(([step, state]) => {
    if (states[step] === state) return [];
    const detail = rows.find((row) => row.step_id === step)?.detail ?? "";
    return [`${ref.label}: step ${step} is ${states[step] ?? "missing"}, expected ${state}${detail === "" ? "" : ` (${detail})`}`];
  });
}

function dataFailures(ref: QuestRef, expected: QuestExpect): string[] {
  const { store } = ref.engine;
  const out: string[] = [];
  const outputs = store.outputs.all(ref.id);
  for (const [step, wanted] of Object.entries(expected.outputs ?? {})) {
    if (!subset(wanted, outputs[step])) {
      out.push(`${ref.label}: outputs of ${step} are ${JSON.stringify(outputs[step] ?? null)}, expected ${JSON.stringify(wanted)}`);
    }
  }
  if (expected.facts !== undefined && !subset(expected.facts, store.facts.all(ref.id))) {
    out.push(`${ref.label}: facts are ${JSON.stringify(store.facts.all(ref.id))}`);
  }
  if (expected.labels !== undefined && !subset(expected.labels, store.labels.all(ref.id))) {
    out.push(`${ref.label}: labels are ${JSON.stringify(store.labels.all(ref.id))}`);
  }
  return out;
}

function questFailures(engine: QuestService, expected: QuestExpect, index: number): string[] {
  const id = engine.store.quests.ids()[index];
  if (id === undefined) return [`quest #${String(index + 1)} (${expected.pipeline}) was never created`];
  const ref: QuestRef = { engine, id, label: `quest #${String(index + 1)} (${expected.pipeline})` };
  return [...stateFailures(ref, expected), ...stepFailures(ref, expected.steps ?? {}), ...dataFailures(ref, expected)];
}

function requestFailures(wanted: RequestExpect[], seen: Recorded[], name: string): string[] {
  if (wanted.length !== seen.length) return [`service ${name} received ${String(seen.length)} requests, expected ${String(wanted.length)}`];
  return wanted.flatMap((entry, i) => {
    const got = seen[i];
    const ok =
      got !== undefined &&
      (entry.method === undefined || got.method === entry.method) &&
      (entry.path === undefined || got.path === entry.path) &&
      (entry.body === undefined || subset(entry.body, got.body)) &&
      (entry.headers === undefined ||
        subset(Object.fromEntries(Object.entries(entry.headers).map(([k, v]) => [k.toLowerCase(), v])), got.headers));
    return ok ? [] : [`service ${name} request #${String(i + 1)} is ${JSON.stringify(got ?? null)}, expected ${JSON.stringify(entry)}`];
  });
}

function promptFailures(agent: string, rule: NonNullable<Scenario["expect"]["prompts"]>[string], seen: string[]): string[] {
  const out: string[] = [];
  if (rule.count !== undefined && seen.length !== rule.count) {
    out.push(`agent ${agent} was prompted ${String(seen.length)} times, expected ${String(rule.count)}`);
  }
  for (const prompt of seen) {
    for (const text of rule.contains) if (!prompt.includes(text)) out.push(`agent ${agent}: prompt lacks ${JSON.stringify(text)}`);
    for (const text of rule.notContains) if (prompt.includes(text)) out.push(`agent ${agent}: prompt contains ${JSON.stringify(text)}`);
  }
  return out;
}

function questsFailures(engine: QuestService, wanted: QuestExpect[]): string[] {
  const count = engine.store.quests.ids().length;
  const out = count === wanted.length ? [] : [`${String(count)} quests were created, expected ${String(wanted.length)}`];
  wanted.forEach((expected, index) => out.push(...questFailures(engine, expected, index)));
  return out;
}

export function checkState(engine: QuestService, services: ReadonlyMap<string, Recorded[]>, wanted: StateExpect): string[] {
  const out = wanted.quests === undefined ? [] : questsFailures(engine, wanted.quests);
  for (const [name, list] of Object.entries(wanted.requests ?? {})) out.push(...requestFailures(list, services.get(name) ?? [], name));
  return out;
}

export function check(e: Expectation): string[] {
  const out: string[] = [];
  const wanted = e.scenario.expect;
  const known = e.engine.config.baseProblems.length;
  if (wanted.problems !== undefined && known !== wanted.problems) {
    out.push(`expected ${String(wanted.problems)} load problems, found ${String(known)}`);
  }
  out.push(...checkState(e.engine, e.services, wanted));
  for (const [agent, rule] of Object.entries(wanted.prompts ?? {})) out.push(...promptFailures(agent, rule, e.prompts.get(agent) ?? []));
  return out;
}
