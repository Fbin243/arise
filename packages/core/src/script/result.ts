import { type ActionResult, type OutcomeKind, type StepContext, caps, outcome } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { kernel } from "../exec/kernel-cap.js";
import { classifyStepError } from "../recovery/classify.js";
import { eventsOf, recordOf } from "./protocol.js";

export type ResultCtx = Pick<StepContext, "use">;

export interface ResultRules {
  kinds: readonly OutcomeKind[];
  granted?: ReadonlySet<string>;
}

export function failedOutcome(out: Extract<ScriptOutput, { kind: "failed" }>): ActionResult {
  if (out.timedOut === true) return outcome("timeout", out.detail);
  if (out.transient === true) return outcome("retry", out.detail);
  const cls = classifyStepError(out.detail).kind;
  if (cls === "transient") return outcome("retry", out.detail);
  if (cls === "quota") return outcome("pause", out.detail);
  return outcome("fail", out.detail);
}

export function parseOutcome(raw: string, kinds: readonly OutcomeKind[]): OutcomeKind | undefined {
  return kinds.find((kind) => kind === raw);
}

function listOf(items: readonly string[]): string {
  const last = items[items.length - 1] ?? "";
  return items.length < 2 ? last : `${items.slice(0, -1).join(", ")} or ${last}`;
}

function filled(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

export function missingGrants(value: Record<string, unknown>, granted: ReadonlySet<string>): string[] {
  const needs: Array<[string, string, boolean]> = [
    ["facts", caps.facts.id, Object.keys(recordOf(value["facts"])).length > 0],
    ["events", caps.events.id, eventsOf(value["events"]).length > 0],
    ["notify", caps.channels.id, filled(value["notify"])],
    ["repo", kernel.id, filled(value["repo"])],
  ];
  return needs.filter(([, cap, used]) => used && !granted.has(cap)).map(([field, cap]) => `${field} (requires ${cap})`);
}

function applyFacts(ctx: ResultCtx, facts: Record<string, unknown>): void {
  if (Object.keys(facts).length === 0) return;
  const api = ctx.use(caps.facts);
  for (const [key, value] of Object.entries(facts)) {
    if (value === null) api.remove(key);
    else api.set(key, value);
  }
}

function emitEvents(ctx: ResultCtx, raw: unknown): string[] {
  const problems: string[] = [];
  const list = eventsOf(raw);
  if (list.length === 0) return problems;
  const events = ctx.use(caps.events);
  for (const ev of list) {
    try {
      events.emit(ev.name, ev.payload, ev.key === undefined ? {} : { key: ev.key });
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  return problems;
}

async function switchRepo(ctx: ResultCtx, raw: unknown): Promise<string | undefined> {
  if (!filled(raw)) return undefined;
  try {
    await ctx.use(kernel).switchRepo(raw.trim());
    return undefined;
  } catch (e) {
    return `cannot switch repository: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export async function applyScriptResult(ctx: ResultCtx, value: Record<string, unknown>, rules: ResultRules): Promise<ActionResult> {
  const raw = typeof value["outcome"] === "string" ? value["outcome"] : "success";
  const kind = parseOutcome(raw, rules.kinds);
  if (kind === undefined) return outcome("fail", `script returned unknown outcome "${raw}" (use ${listOf(rules.kinds)})`);
  const missing = rules.granted === undefined ? [] : missingGrants(value, rules.granted);
  if (missing.length > 0) return outcome("fail", `script returned ${missing.join(", ")} but the action does not declare the capability`);
  applyFacts(ctx, recordOf(value["facts"]));
  const failure = await switchRepo(ctx, value["repo"]);
  if (failure !== undefined) return outcome("fail", failure);
  const problems = emitEvents(ctx, value["events"]);
  if (filled(value["notify"])) await ctx.use(caps.channels).send({ kind: "info", text: value["notify"] });
  const detail = typeof value["detail"] === "string" ? value["detail"] : "";
  const note = problems.length === 0 ? "" : `\nevents rejected: ${problems.join("; ")}`;
  const outputs = recordOf(value["outputs"]);
  return Object.keys(outputs).length === 0 ? outcome(kind, `${detail}${note}`) : outcome(kind, `${detail}${note}`, outputs);
}
