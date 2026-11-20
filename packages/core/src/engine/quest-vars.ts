import { required } from "../required.js";
import { recordOf } from "../script/protocol.js";
import type { EngineDeps } from "./deps.js";
import { type Vars, flatten, renderDeep, renderString, stringify } from "./template.js";

const MARK = "{{diff}}";

export function questValues(d: EngineDeps, questId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const q = d.store.quests.must(questId);
  const outputs: Record<string, unknown> = {};
  for (const [step, fields] of Object.entries(d.store.outputs.all(questId))) {
    for (const [field, value] of Object.entries(fields)) outputs[`steps.${step}.outputs.${field}`] = value;
  }
  return {
    ...d.store.facts.all(questId),
    ...outputs,
    "quest.id": q.id,
    "quest.title": q.title,
    "quest.prompt": q.prompt,
    "quest.branch": q.branch ?? "",
    "quest.pipeline": q.pipeline,
    prompt: q.prompt,
    title: q.title,
    branch: q.branch ?? "",
    ...extra,
  };
}

export function questVars(d: EngineDeps, questId: string, extra: Vars = {}): Vars {
  return Object.fromEntries(Object.entries(questValues(d, questId, extra)).map(([key, value]) => [key, stringify(value)]));
}

export function eventVars(payload: Record<string, unknown>): Vars {
  return flatten(payload, "event.");
}

export async function workspaceDelta(d: EngineDeps, questId: string): Promise<string> {
  const dir = required(d.store.quests.must(questId).worktree, "workspace");
  return await d.ports.workspace.diffText(dir, d.config.workspace.baseBranch);
}

async function attachDelta(d: EngineDeps, questId: string, values: Record<string, unknown>, source: unknown): Promise<void> {
  const key = MARK.slice(2, -2);
  if (!JSON.stringify(source).includes(MARK) || values[key] !== undefined) return;
  values[key] = await workspaceDelta(d, questId);
}

export async function resolveWith(d: EngineDeps, questId: string, value: Record<string, unknown>): Promise<Record<string, unknown>> {
  const values = questValues(d, questId);
  await attachDelta(d, questId, values, value);
  return recordOf(renderDeep(value, values));
}

export async function renderTemplate(d: EngineDeps, questId: string, tpl: string, extra: Vars = {}): Promise<string> {
  const vars = questVars(d, questId, extra);
  await attachDelta(d, questId, vars, tpl);
  return renderString(tpl, vars);
}
