import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GuardrailDecisionSchema, type GuardrailPoint } from "@arise/sdk/plugin";
import { parse } from "yaml";
import { z } from "zod";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { ScriptFieldsSchema } from "../registry/schemas.js";
import { runScript, scriptDirs } from "../script/protocol.js";
import type { EngineDeps } from "./deps.js";

const GuardrailSchema = ScriptFieldsSchema.extend({
  points: z.array(z.enum(["beforeAgent", "afterAgent", "beforeStep", "afterStep"])).min(1),
});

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

function directory(d: EngineDeps, questId: string): string {
  const quest = d.store.quests.must(questId);
  if (quest.worktree !== null) return quest.worktree;
  if (quest.repo_id !== null) return d.store.repos.must(quest.repo_id).path;
  return d.home ?? ".";
}

export async function applyGuardrails(a: GuardrailRun): Promise<GuardedInput> {
  const { d, questId } = a;
  const quest = d.store.quests.must(questId);
  const pipeline = d.pipelines.get(quest.pipeline)?.value;
  const ids = new Set([...d.config.guardrails, ...(pipeline?.guardrails ?? []), ...(a.guardrails ?? [])]);
  let input = a.input;
  for (const id of ids) {
    const path = find(d, questId, id);
    const def = GuardrailSchema.parse(parse(readFileSync(path, "utf8")));
    if (!def.points.includes(a.point)) continue;
    const result = await runScript(
      d.ports.script,
      def,
      {
        kind: "guardrail",
        dirs: scriptDirs(path, d.home),
        cwd: directory(d, questId),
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
