import { recordOf } from "../script/protocol.js";
import type { EngineDeps } from "./deps.js";
import { type Vars, flatten, renderDeep, renderString, stringify } from "./template.js";

const MARKS = ["{{repo.diff}}", "{{diff}}"];
const DELTA_KEYS = ["repo.diff", "diff"];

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

function eraseMarks(value: unknown): unknown {
  if (typeof value === "string") return MARKS.reduce((text, mark) => text.replaceAll(mark, ""), value);
  if (Array.isArray(value)) return value.map(eraseMarks);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, eraseMarks(item)]));
  }
  return value;
}

async function attachDelta(d: EngineDeps, questId: string, values: Record<string, unknown>, source: unknown): Promise<unknown> {
  const text = JSON.stringify(source);
  if (!MARKS.some((mark) => text.includes(mark)) || values["repo.diff"] !== undefined) return source;
  const delta = await workspaceDelta(d, questId);
  if (delta === "") return eraseMarks(source);
  for (const key of DELTA_KEYS) values[key] = delta;
  return source;
}

export async function resolveWith(d: EngineDeps, questId: string, value: Record<string, unknown>): Promise<Record<string, unknown>> {
  const values = questValues(d, questId);
  return recordOf(renderDeep(await attachDelta(d, questId, values, value), values));
}

export async function renderTemplate(d: EngineDeps, questId: string, tpl: string, extra: Vars = {}): Promise<string> {
  const vars = questVars(d, questId, extra);
  const source = await attachDelta(d, questId, vars, tpl);
  return renderString(typeof source === "string" ? source : tpl, vars);
}
