import { existsSync } from "node:fs";
import { join } from "node:path";
import { GuardrailDecisionSchema, type GuardrailPoint } from "@arise/sdk/plugin";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { ConceptFileError, readGuardrail } from "../registry/concept-file.js";
import { lowerGuardrail } from "../registry/schemas/guardrail.js";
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

export async function applyGuardrails(a: GuardrailRun): Promise<GuardedInput> {
  const { d, questId } = a;
  const quest = d.store.quests.must(questId);
  const pipeline = d.pipelines.get(quest.pipeline)?.value;
  const ids = new Set([...d.config.guardrails, ...(pipeline?.guardrails ?? []), ...(a.guardrails ?? [])]);
  let input = a.input;
  for (const id of ids) {
    const path = find(d, questId, id);
    const read = readGuardrail(path);
    if (!read.ok) throw new ConceptFileError(read.problems);
    if (!read.value.enabled) continue;
    const def = lowerGuardrail(read.value);
    if (!def.points.includes(a.point)) continue;
    if (!appliesTo(def.labels, d.store.labels.all(questId))) continue;
    const result = await runScript(
      d.ports.script,
      def,
      {
        kind: "guardrail",
        dirs: scriptDirs(path, d.home),
        cwd: questDir(d, questId),
        home: d.home,
        key: d.env,
        signal: d.runs.of(questId, a.stepId).ctl.signal,
      },
      { point: a.point, input, quest: { id: questId }, step: { id: a.stepId } },
    );
    if (result.kind !== "json") throw new ConfigError(`guardrail ${id}: expected a decision object`);
    const decision = GuardrailDecisionSchema.parse(result.value);
    switch (decision.decision) {
      case "allow":
        break;
      case "block":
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
