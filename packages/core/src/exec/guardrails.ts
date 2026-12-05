import { existsSync } from "node:fs";
import { join } from "node:path";
import { GuardrailDecisionSchema, type GuardrailPoint } from "@arise/sdk/plugin";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { ConceptFileError, readGuardrail } from "../registry/concept-file.js";
import { lowerGuardrail } from "../registry/schemas/guardrail.js";
import { METRICS } from "../telemetry/metrics.js";
import { runScript, scriptDirs } from "../script/protocol.js";
import type { EngineDeps } from "./deps.js";
import { questDir } from "./quest-dir.js";

interface GuardrailRun {
  d: EngineDeps;
  questId: string;
  stepId: string;
  point: GuardrailPoint;
  input: Record<string, unknown>;
  guardrails?: readonly string[];
}

export interface GuardedInput {
  input: Record<string, unknown>;
  retry: string | undefined;
}

function appliesTo(required: Record<string, string>, labels: Record<string, string>): boolean {
  return Object.entries(required).every(([key, value]) => labels[key] === value);
}

function find(d: EngineDeps, questId: string, id: string): string {
  if (d.guardrailFile !== undefined) {
    const path = d.guardrailFile(questId, id);
    if (path !== undefined) return path;
    throw new ConfigError(`unknown guardrail ${id}`);
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) throw new ConfigError(`invalid guardrail id ${id}`);
  const quest = d.store.quests.must(questId);
  const repo = quest.repo_id === null ? undefined : d.store.repos.must(quest.repo_id);
  const roots = [...(repo === undefined ? [] : [join(repo.path, ".arise")]), ...(d.home === null ? [] : [d.home])];
  for (const root of roots) {
    for (const ext of [".yaml", ".yml"]) {
      const path = join(root, "guardrails", `${id}${ext}`);
      if (existsSync(path)) return path;
    }
  }
  throw new ConfigError(`unknown guardrail ${id}`);
}

type Lowered = ReturnType<typeof lowerGuardrail>;

function activeGuardrail(a: GuardrailRun, id: string): { path: string; def: Lowered } | undefined {
  const path = find(a.d, a.questId, id);
  const read = readGuardrail(path);
  if (!read.ok) throw new ConceptFileError(read.problems);
  if (!read.value.enabled) return undefined;
  const def = lowerGuardrail(read.value);
  if (!def.points.includes(a.point)) return undefined;
  return appliesTo(def.labels, a.d.store.labels.all(a.questId)) ? { path, def } : undefined;
}

async function decisionOf(a: GuardrailRun, id: string, active: { path: string; def: Lowered }, input: Record<string, unknown>) {
  const { d, questId } = a;
  const result = await runScript(
    d.ports.script,
    active.def,
    {
      kind: "guardrail",
      dirs: scriptDirs(active.path, d.home),
      cwd: questDir(d, questId),
      home: d.home,
      key: d.env,
      signal: d.runs.of(questId, a.stepId).ctl.signal,
    },
    { point: a.point, input, quest: { id: questId }, step: { id: a.stepId } },
  );
  if (result.kind === "failed" && result.timedOut === true) {
    throw new ConfigError(`guardrail ${id}: timed out after ${active.def.timeoutSec}s`);
  }
  if (result.kind !== "json") throw new ConfigError(`guardrail ${id}: expected a decision object`);
  return GuardrailDecisionSchema.parse(result.value);
}

export async function applyGuardrails(a: GuardrailRun): Promise<GuardedInput> {
  const { d, questId } = a;
  const quest = d.store.quests.must(questId);
  const pipeline = d.pipelines.get(quest.pipeline)?.value;
  const ids = new Set([...d.config.guardrails, ...(pipeline?.guardrails ?? []), ...(a.guardrails ?? [])]);
  let input = a.input;
  for (const id of ids) {
    const active = activeGuardrail(a, id);
    if (active === undefined) continue;
    const decision = await decisionOf(a, id, active, input);
    switch (decision.decision) {
      case "allow":
        break;
      case "block":
        d.telemetry.metrics.count(METRICS.guardrailBlocks, { guardrail: id, point: a.point });
        d.telemetry.log.warn({ guardrail: id, point: a.point, reason: decision.reason }, "guardrail blocked");
        throw new PolicyError(decision.reason, decision.needsHuman === true);
      case "modify":
        input = decision.input;
        break;
      case "retry":
        if (a.point !== "afterAgent") throw new ConfigError(`guardrail ${id}: retry is only valid at afterAgent`);
        return { input, retry: decision.reason };
    }
  }
  return { input, retry: undefined };
}
