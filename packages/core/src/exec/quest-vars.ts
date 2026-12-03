import { recordOf } from "../script/protocol.js";
import { eventContext } from "../event-context.js";
import { lastEvent } from "./step-expr.js";
import type { EngineDeps } from "./deps.js";
import { type Vars, flatten, renderDeep, renderString, stringify } from "./template.js";

export function questValues(d: EngineDeps, questId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const q = d.store.quests.must(questId);
  const facts = d.store.facts.all(questId);
  const outputs: Record<string, unknown> = {};
  for (const [step, fields] of Object.entries(d.store.outputs.all(questId))) {
    for (const [field, value] of Object.entries(fields)) outputs[`steps.${step}.outputs.${field}`] = value;
  }
  for (const step of d.store.steps.list(questId)) {
    outputs[`steps.${step.step_id}.outputs.file`] = step.output_file ?? "";
  }
  return {
    ...facts,
    ...eventContext(lastEvent(d, questId)),
    ...Object.fromEntries(Object.entries(facts).map(([key, value]) => [`facts.${key}`, value])),
    ...outputs,
    "quest.id": q.id,
    "quest.title": q.title,
    "quest.prompt": q.prompt,
    "quest.ref": q.ref ?? "",
    "quest.pipeline": q.pipeline,
    prompt: q.prompt,
    title: q.title,
    ...(q.repo_id === null ? {} : d.ports.repo.vars(q.ref)),
    ...extra,
  };
}

export function questVars(d: EngineDeps, questId: string, extra: Vars = {}): Vars {
  return Object.fromEntries(Object.entries(questValues(d, questId, extra)).map(([key, value]) => [key, stringify(value)]));
}

export function questFields(d: EngineDeps, questId: string): Record<string, string> {
  const q = d.store.quests.must(questId);
  if (q.repo_id === null) return {};
  const prefix = "quest.";
  return Object.fromEntries(
    Object.entries(d.ports.repo.vars(q.ref))
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value]),
  );
}

export function eventVars(payload: Record<string, unknown>): Vars {
  return flatten(payload, "event.");
}

export async function workspaceDelta(d: EngineDeps, questId: string): Promise<string> {
  const q = d.store.quests.must(questId);
  if (q.repo_id === null || q.workdir === null) return "";
  return await d.ports.repo.diff(q.workdir, d.config.workspace.base);
}

export function resolveWith(
  d: EngineDeps,
  questId: string,
  value: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return recordOf(renderDeep(value, questValues(d, questId, extra)));
}

export function renderTemplate(d: EngineDeps, questId: string, tpl: string, extra: Vars = {}): string {
  return renderString(tpl, questValues(d, questId, extra));
}
