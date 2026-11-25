import type { BusEvent } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { z } from "zod/v4";
import { eventContext } from "../event-context.js";
import { renderDeep } from "../exec/template.js";
import { recordOf, type ScriptSpec } from "../script/protocol.js";
import { conditionOf, triggerIfMatches } from "../triggers/match.js";
import { applyScriptFilter } from "../triggers/filter.js";
import { RequestSchema, type RouteDecision } from "./request.js";
import type { RouteTable } from "./table.js";

const SelectionSchema = z.strictObject({
  pipeline: z.string().min(1),
  with: z.record(z.string(), z.unknown()).default({}),
  facts: z.record(z.string(), z.unknown()).default({}),
  prompt: z.string().min(1).optional(),
});

export interface RouteScripts {
  runScript(spec: ScriptSpec, fields: Record<string, unknown>): Promise<ScriptOutput>;
  onError?(detail: string): void;
}

export type RouteResult =
  | {
      ok: true;
      pipeline: string;
      prompt: string;
      with: Record<string, unknown>;
      facts: Record<string, unknown>;
      route: RouteDecision;
      errors: string[];
    }
  | { ok: false; error: string; suggestions: string[]; action: "reject" | "reply"; deliver: string[]; errors: string[] };

type Selection = z.output<typeof SelectionSchema>;

function rejected(table: RouteTable, error: string, errors: string[] = [], deliver: string[] = []): RouteResult {
  return { ok: false, error, suggestions: [...table.pipelines].sort(), action: deliver.length === 0 ? "reject" : "reply", deliver, errors };
}

function selected(table: RouteTable, event: BusEvent, selection: Selection, route: RouteDecision): RouteResult {
  if (!table.pipelines.has(selection.pipeline)) return rejected(table, `unknown or disabled pipeline "${selection.pipeline}"`);
  const request = RequestSchema.parse(event.payload);
  return {
    ok: true,
    pipeline: selection.pipeline,
    prompt: selection.prompt ?? request.text,
    with: selection.with,
    facts: { ...request.facts, ...selection.facts, "route.with": selection.with, route },
    route,
    errors: [],
  };
}

async function scriptOutput(scripts: RouteScripts | undefined, path: string, event: BusEvent, rule: string): Promise<ScriptOutput> {
  if (scripts === undefined) return { kind: "failed", detail: "route script runner is not configured" };
  try {
    return await scripts.runScript(
      { run: path, args: [], env: {}, timeoutSec: 10 },
      { kind: "route", ...eventContext(event), trigger: rule },
    );
  } catch (error) {
    return { kind: "failed", detail: error instanceof Error ? error.message : String(error) };
  }
}

function scriptError(output: ScriptOutput): string | undefined {
  if (output.kind === "failed") return output.detail;
  if (output.kind === "text") return "expected a JSON route result";
  return undefined;
}

export async function resolveRoute(event: BusEvent, table: RouteTable, scripts?: RouteScripts): Promise<RouteResult> {
  if (event.name !== "request.received") return rejected(table, "expected request.received");
  const parsed = RequestSchema.safeParse(event.payload);
  if (!parsed.success) return rejected(table, `invalid request: ${parsed.error.message}`);
  const request = parsed.data;
  const current = { ...event, payload: request };
  const decision = (by: RouteDecision["by"], rule: string): RouteDecision => ({ by, rule, request: event.id });
  const choose = (pipeline: string, by: RouteDecision["by"], rule: string): RouteResult =>
    selected(table, current, { pipeline, with: {}, facts: {} }, decision(by, rule));
  if (request.pipeline !== undefined) return choose(request.pipeline, "explicit", request.pipeline);
  const channel = request.channel === undefined ? undefined : table.channels.get(request.channel);
  if (channel !== undefined) return choose(channel, "channel", request.channel ?? "");
  return await resolveTable(current, table, scripts, decision);
}

function terminalResult(table: RouteTable, route: Extract<RouteTable["routes"][number], { else: string }>, errors: string[]): RouteResult {
  const deliver = errors.length === 0 && route.else === "reply" ? route.deliver : [];
  return rejected(table, "no matching route", errors, deliver);
}

async function resolveTable(
  event: BusEvent,
  table: RouteTable,
  scripts: RouteScripts | undefined,
  decision: (by: RouteDecision["by"], rule: string) => RouteDecision,
): Promise<RouteResult> {
  const errors: string[] = [];
  for (const [index, route] of table.routes.entries()) {
    if ("else" in route) return terminalResult(table, route, errors);
    if (!triggerIfMatches(conditionOf(route), event)) continue;
    const rule = route.id ?? String(index);
    const result = await evaluateRoute({ route, rule, event, scripts });
    if (result.kind === "silent") continue;
    if (result.kind === "failed") {
      const detail = `route script failed (${rule}): ${result.detail}`;
      errors.push(detail);
      scripts?.onError?.(detail);
      continue;
    }
    const by = "route" in route ? "script" : "static";
    const resolved = selected(table, event, result.selection, decision(by, rule));
    return { ...resolved, errors };
  }
  return rejected(table, "no matching route", errors);
}

async function evaluateRoute(input: {
  route: Exclude<RouteTable["routes"][number], { else: string }>;
  rule: string;
  event: BusEvent;
  scripts: RouteScripts | undefined;
}): Promise<{ kind: "selected"; selection: Selection } | { kind: "silent" } | { kind: "failed"; detail: string }> {
  const { route, rule, event, scripts } = input;
  let current = event;
  if (route.filter !== undefined) {
    const output = await scriptOutput(scripts, route.filter, event, rule);
    if (output.kind === "failed") return output;
    const filtered = applyScriptFilter(output, event);
    if (filtered === undefined) return { kind: "silent" };
    current = filtered;
  }
  if ("pipeline" in route)
    return {
      kind: "selected",
      selection: { pipeline: route.pipeline, with: recordOf(renderDeep(route.with, eventContext(current))), facts: {} },
    };
  const output = await scriptOutput(scripts, route.route, current, rule);
  const problem = scriptError(output);
  if (problem !== undefined) return { kind: "failed", detail: problem };
  if (output.kind !== "json" || output.value["ignore"] === true) return { kind: "silent" };
  const parsed = SelectionSchema.safeParse(output.value);
  return parsed.success ? { kind: "selected", selection: parsed.data } : { kind: "failed", detail: parsed.error.message };
}
