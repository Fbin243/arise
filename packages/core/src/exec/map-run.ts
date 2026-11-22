import { outcome } from "@arise/sdk/plugin";
import type { ActionStepResult } from "../fsm/types.js";
import { ConfigError } from "../fsm/errors.js";
import type { Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import { resolveWith } from "./quest-vars.js";

export interface Slot {
  index: number;
  item: unknown;
  as: string;
}

export interface MapRun {
  d: EngineDeps;
  questId: string;
  step: Step;
  parallel: boolean;
}

type ItemResult = { state: "done"; outputs: Record<string, unknown> } | { state: "failed"; detail: string };

interface Saved {
  items: unknown[];
  results: Record<string, ItemResult>;
  started: number[];
}

interface Tally {
  blocked: string | undefined;
}

type Verdict = "continue" | "stop";

const MARK = "map";

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function resultOf(value: unknown): ItemResult | undefined {
  const raw = recordOf(value);
  if (raw["state"] === "done") return { state: "done", outputs: recordOf(raw["outputs"]) };
  if (raw["state"] === "failed" && typeof raw["detail"] === "string") return { state: "failed", detail: raw["detail"] };
  return undefined;
}

function load(run: MapRun): Saved | undefined {
  const saved = run.d.store.stepState.mark(run.questId, run.step.id, MARK);
  if (typeof saved !== "object" || saved === null) return undefined;
  const items: unknown = Reflect.get(saved, "items");
  const started: unknown = Reflect.get(saved, "started");
  if (!Array.isArray(items)) return undefined;
  const results = Object.fromEntries(
    Object.entries(recordOf(Reflect.get(saved, "results"))).flatMap(([key, value]) => {
      const result = resultOf(value);
      return result === undefined ? [] : [[key, result] as const];
    }),
  );
  return { items, results, started: Array.isArray(started) ? started.filter((n): n is number => typeof n === "number") : [] };
}

function save(run: MapRun, saved: Saved): void {
  run.d.store.stepState.setMark(run.questId, run.step.id, MARK, saved);
}

function listOf(run: MapRun, over: string): unknown[] {
  const value = resolveWith(run.d, run.questId, { list: `{{ ${over} }}` })["list"];
  if (!Array.isArray(value)) throw new ConfigError(`step ${run.step.id}: map.over ${over} did not resolve to a list`);
  return value;
}

function itemResult(result: ActionStepResult): ItemResult | "wait" | { blocked: string } {
  switch (result.kind) {
    case "success":
      return { state: "done", outputs: result.outputs ?? {} };
    case "wait":
      return "wait";
    case "retry":
      return result.contended === undefined ? { state: "failed", detail: result.detail } : { blocked: result.contended };
    case "fail":
    case "revise":
    case "halt":
    case "timeout":
    case "pause":
      return { state: "failed", detail: result.detail === "" ? result.kind : result.detail };
  }
}

async function lanes(count: number, todo: number[], work: (index: number) => Promise<Verdict>): Promise<void> {
  let cursor = 0;
  const lane = async (): Promise<void> => {
    while (cursor < todo.length) {
      const index = todo[cursor++];
      if (index === undefined || (await work(index)) === "stop") return;
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: Math.min(count, todo.length) }, lane));
  const failed = settled.find((entry) => entry.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

function summarize(saved: Saved, tally: Tally, aborted: boolean): ActionStepResult {
  const total = saved.items.length;
  const results = saved.items.map((_, index) => saved.results[String(index)]);
  const done = results.filter((result) => result?.state === "done").length;
  const queued = results.filter((result) => result === undefined).length;
  if (queued > 0) {
    if (aborted) return outcome("halt", `interrupted with ${String(queued)} items unfinished`);
    if (tally.blocked !== undefined && saved.started.length === 0) {
      const detail = `waiting for semaphore ${tally.blocked} (${String(done)}/${String(total)} items done)`;
      return { ...outcome("retry", detail), contended: tally.blocked };
    }
    return outcome("wait", `${String(done)}/${String(total)} items done, ${String(saved.started.length)} running`);
  }
  const failures = results.flatMap((result, index) => (result?.state === "failed" ? [`#${String(index)}: ${result.detail}`] : []));
  if (failures.length > 0) return outcome("fail", `${String(failures.length)} of ${String(total)} items failed: ${failures.join("; ")}`);
  const items = results.map((result) => (result?.state === "done" ? result.outputs : {}));
  return outcome("success", `${String(total)} items done`, { items, count: total });
}

export async function runMap(run: MapRun, one: (slot: Slot) => Promise<ActionStepResult>): Promise<ActionStepResult> {
  const { d, questId, step } = run;
  const map = step.map;
  if (map === undefined) throw new ConfigError(`step ${step.id} has no map`);
  const saved = load(run) ?? { items: listOf(run, map.over), results: {}, started: [] };
  const tally: Tally = { blocked: undefined };
  const signal = d.runs.of(questId, step.id).ctl.signal;
  const attempt = async (index: number): Promise<Verdict> => {
    if (signal.aborted) return "stop";
    const result = itemResult(await one({ index, item: saved.items[index], as: map.as }));
    if (result === "wait") {
      if (!saved.started.includes(index)) saved.started.push(index);
      save(run, saved);
      return "stop";
    }
    if (typeof result === "object" && "blocked" in result) {
      tally.blocked ??= result.blocked;
      return "stop";
    }
    saved.results[String(index)] = result;
    saved.started = saved.started.filter((n) => n !== index);
    save(run, saved);
    return "continue";
  };
  save(run, saved);
  const polling = saved.started.filter((index) => saved.results[String(index)] === undefined);
  await lanes(polling.length, polling, attempt);
  const fresh = saved.items.flatMap((_, index) =>
    saved.results[String(index)] === undefined && !saved.started.includes(index) ? [index] : [],
  );
  const width = run.parallel ? map.maxParallel : 1;
  await lanes(Math.max(0, width - saved.started.length), fresh, attempt);
  return summarize(saved, tally, signal.aborted);
}
