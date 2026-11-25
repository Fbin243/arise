import { CORE_EVENT_PREFIX, FREE_EVENT_PREFIX } from "../bus.js";
import type { KindSets } from "../modules/set.js";
import { CORE_OPTIONS, WaitTriggersSchema, WatchCallSchema } from "./action-options.js";
import { aliasMap } from "./agents.js";
import type { Registries, Registry } from "./load.js";
import type { Report } from "./report.js";
import type { Step } from "./schemas/pipeline.js";
import { optionProblems } from "./options-validation.js";
import { jsonSchema } from "../actions/json-schema.js";

export function checkRefs<T>(rep: Report, kind: string, names: string[], reg: Registry<T>): void {
  for (const r of names) {
    const e = reg.get(r);
    if (!e) rep.add(`unknown ${kind} "${r}"`);
    else if (!e.enabled) rep.add(`${kind} "${r}" is disabled`);
  }
}

export function checkAgentRef(rep: Report, ref: string, r: Registries): void {
  const id = aliasMap(r.agents).get(ref);
  if (id === undefined) rep.add(`unknown agent "${ref}"`);
  else if (!r.agents.get(id)?.enabled) rep.add(`agent "${ref}" is disabled`);
}

export function eventKnown(name: string, kinds: KindSets): boolean {
  if (name.startsWith("request.")) return false;
  return kinds.events.has(name) || name.startsWith(CORE_EVENT_PREFIX) || name.startsWith(FREE_EVENT_PREFIX);
}

export function templated(v: unknown): boolean {
  return JSON.stringify(v).includes("{{");
}

export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function checkWait(rep: Report, s: Step, kinds: KindSets | undefined, registries?: Registries): void {
  if (s.uses !== "wait" || kinds === undefined) return;
  const triggerList = WaitTriggersSchema.safeParse(s.with["triggers"]);
  const triggers = triggerList.success ? triggerList.data : [];
  for (const trigger of triggers) {
    for (const name of [trigger.when].flat()) {
      if (!eventKnown(name, kinds)) rep.add(kinds.explain("event", name));
    }
  }
  const rawWatch = WatchCallSchema.safeParse(s.with["watch"]);
  if (rawWatch.success) checkWatch(rep, rawWatch.data, kinds, registries);
}

function checkWatch(rep: Report, watch: { uses: string; with: Record<string, unknown> }, kinds: KindSets, registries?: Registries): void {
  const declared = registries?.watchers.get(watch.uses);
  if (declared !== undefined) {
    if (!declared.enabled) rep.add(`watcher "${watch.uses}" is disabled`);
    for (const problem of optionProblems(jsonSchema(declared.value.paramSchema), watch.with, true)) rep.add(`watch.with ${problem}`);
  } else if (!kinds.watchers.has(watch.uses)) rep.add(kinds.explain("watcher", watch.uses));
  else for (const p of kinds.watcherOptions(watch.uses, watch.with, true)) rep.add(`watch.with ${p}`);
}

export function checkRecovery(rep: Report, s: Step): void {
  if (s.uses === "approval" && s.maxWaitMin !== undefined) rep.add("approval steps use remindMin (a reminder), not maxWaitMin");
  if (s.uses !== "approval" && s.remindMin !== undefined) rep.add("remindMin only applies to approval steps");
  if (!["wait", "script", "approval", "pipeline.call"].includes(s.uses) && s.map === undefined && s.maxWaitMin !== undefined)
    rep.add("maxWaitMin only applies to wait, script, pipeline.call and map steps");
}

export function checkAction(rep: Report, s: Step, kinds: KindSets | undefined): void {
  if (s.uses === "wait.resolve") {
    rep.add("wait.resolve is only available from an attempt-bound trigger");
    return;
  }
  if (s.uses === "pipeline") {
    rep.add(
      "a step cannot nest a pipeline with uses: pipeline; wait for one with uses: pipeline.call or start one with uses: pipeline.start",
    );
    return;
  }
  if (kinds === undefined) {
    for (const problem of optionProblems(CORE_OPTIONS[s.uses], s.with, true)) rep.add(`with ${problem}`);
    return;
  }
  if (!kinds.actions.has(s.uses)) {
    rep.add(kinds.explain("action", s.uses));
    return;
  }
  for (const p of kinds.actionOptions(s.uses, s.with, true)) rep.add(`with ${p}`);
}

export function checkStepRefs(rep: Report, s: Step, r: Registries): void {
  const own = s.with["agent"];
  if (typeof own === "string" && !templated(own)) checkAgentRef(rep, own, r);
  checkRefs(rep, "skill", strings(s.with["skills"]), r.skills);
  checkRefs(rep, "tool", strings(s.with["tools"]), r.tools);
  checkRefs(rep, "mcp", strings(s.with["mcps"]), r.mcps);
}
