import type { KindSets } from "../modules/set.js";
import type { Registries } from "./load.js";
import { Report } from "./report.js";
import type { PipelineDef, Step } from "./schemas/pipeline.js";
import { checkAction, checkStepRefs, templated } from "./validate-steps.js";

const NO_MAP = ["wait", "wait.resolve", "approval", "agent"];
const NO_COMPENSATION = ["wait", "wait.resolve", "approval", "pipeline.call"];

function pipelineName(step: Step): string | undefined {
  const name = step.with["pipeline"];
  return step.uses === "pipeline.call" && typeof name === "string" && !templated(name) ? name : undefined;
}

function ancestors(p: PipelineDef, id: string): Set<string> {
  const byId = new Map(p.steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const queue = [...(byId.get(id)?.needs ?? [])];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(byId.get(next)?.needs ?? []));
  }
  return seen;
}

function checkMap(rep: Report, p: PipelineDef, s: Step): void {
  const { map } = s;
  if (map === undefined) return;
  if (NO_MAP.includes(s.uses)) {
    rep.add(
      s.uses === "agent"
        ? "map cannot fan out an agent step; call a pipeline per item with uses: pipeline.call so each item gets its own quest"
        : `map cannot fan out a ${s.uses} step`,
    );
  }
  const source = /^steps\.([A-Za-z0-9_-]+)\./.exec(map.over)?.[1];
  if (source !== undefined && !ancestors(p, s.id).has(source)) rep.add(`map.over reads steps.${source} but the step does not need it`);
}

function checkCallTarget(rep: Report, s: Step, r: Registries): void {
  const name = pipelineName(s);
  if (name === undefined) return;
  const target = r.pipelines.get(name);
  if (target === undefined) rep.add(`unknown pipeline "${name}"`);
  else if (!target.enabled) rep.add(`pipeline "${name}" is disabled`);
}

function checkCompensation(problems: string[], p: PipelineDef, r: Registries, kinds: KindSets | undefined): void {
  const ids = new Set(p.steps.map((s) => s.id));
  for (const s of p.onCancel) {
    const rep = new Report(`pipeline ${p.id} on.cancel ${s.id}`, problems);
    if (ids.has(s.id)) rep.add("duplicate step id");
    ids.add(s.id);
    if (NO_COMPENSATION.includes(s.uses)) rep.add(`a compensation step cannot use ${s.uses}`);
    else checkAction(rep, s, kinds);
    checkStepRefs(rep, s, r);
  }
}

export function checkFlow(problems: string[], p: PipelineDef, r: Registries, kinds: KindSets | undefined): void {
  for (const s of p.steps) {
    const rep = new Report(`pipeline ${p.id} step ${s.id}`, problems);
    checkMap(rep, p, s);
    checkCallTarget(rep, s, r);
  }
  checkCompensation(problems, p, r, kinds);
}

function callees(p: PipelineDef): string[] {
  return p.steps.flatMap((s) => {
    const name = pipelineName(s);
    return name === undefined ? [] : [name];
  });
}

export function callCycles(r: Registries): string[] {
  const graph = new Map([...r.pipelines].filter(([, e]) => e.enabled).map(([id, e]) => [id, callees(e.value)]));
  const problems: string[] = [];
  const state = new Map<string, number>();
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      problems.push(`pipelines call each other in a cycle: ${[...path.slice(path.indexOf(id)), id].join(" -> ")}`);
      return;
    }
    state.set(id, 1);
    for (const next of graph.get(id) ?? []) visit(next, [...path, id]);
    state.set(id, 2);
  };
  for (const id of graph.keys()) visit(id, []);
  return problems;
}
