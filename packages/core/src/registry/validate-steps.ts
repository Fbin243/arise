import { CORE_EVENT_PREFIX, FREE_EVENT_PREFIX } from "../bus.js";
import type { KindSets } from "../modules/set.js";
import { CORE_OPTIONS, WaitOptionsSchema } from "./action-options.js";
import { aliasMap } from "./agents.js";
import type { Registries, Registry } from "./load.js";
import { Report } from "./report.js";
import { EventRefSchema, PollSchema, type EventRef, type Step } from "./schemas.js";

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
  return kinds.events.has(name) || name.startsWith(CORE_EVENT_PREFIX) || name.startsWith(FREE_EVENT_PREFIX);
}

export function templated(v: unknown): boolean {
  return JSON.stringify(v).includes("{{");
}

export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function eventRefsOf(v: unknown): EventRef[] {
  const list = v === undefined ? [] : [v].flat();
  return list.flatMap((item) => {
    const parsed = EventRefSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function waitWatch(
  parsed: ReturnType<typeof WaitOptionsSchema.safeParse>,
  raw: Record<string, unknown>,
): { id: string; options: Record<string, unknown> } | undefined {
  const watchId = parsed.success ? parsed.data.watch?.uses : undefined;
  const poll = PollSchema.safeParse(parsed.success ? parsed.data.poll : raw["poll"]);
  const id = watchId ?? (poll.success ? poll.data.probe : undefined);
  if (id === undefined) return undefined;
  const options = parsed.success ? (parsed.data.watch?.with ?? parsed.data.poll?.with ?? {}) : {};
  return { id, options };
}

export function checkWait(rep: Report, s: Step, kinds: KindSets | undefined): void {
  if (s.uses !== "wait" || kinds === undefined) return;
  const parsed = WaitOptionsSchema.safeParse(s.with);
  const until = parsed.success ? parsed.data.until : s.with["until"];
  const failOn = parsed.success ? parsed.data.failOn : s.with["failOn"];
  const react = parsed.success ? parsed.data.react : s.with["react"];
  for (const ref of [...eventRefsOf(until), ...eventRefsOf(failOn), ...eventRefsOf(react)]) {
    if (!eventKnown(ref.event, kinds)) rep.add(kinds.explain("event", ref.event));
  }
  const watch = waitWatch(parsed, s.with);
  if (watch === undefined) return;
  if (!kinds.watchers.has(watch.id)) rep.add(kinds.explain("watcher", watch.id));
  else if (!templated(watch.options)) for (const p of kinds.watcherOptions(watch.id, watch.options)) rep.add(`watch.with ${p}`);
}

export function checkRecovery(rep: Report, s: Step): void {
  if (s.uses === "approval" && s.maxWaitMin !== undefined) rep.add("approval steps use remindMin (a reminder), not maxWaitMin");
  if (s.uses !== "approval" && s.remindMin !== undefined) rep.add("remindMin only applies to approval steps");
  if (!["wait", "script", "approval"].includes(s.uses) && s.maxWaitMin !== undefined)
    rep.add("maxWaitMin only applies to wait and script steps");
}

export function checkAction(rep: Report, s: Step, kinds: KindSets | undefined): void {
  if (s.uses === "pipeline" || s.uses === "pipeline.call") {
    rep.add("nested sub-pipelines are not supported; use then: { uses: pipeline.start } on a cron, webhook or trigger");
    return;
  }
  if (kinds === undefined) {
    const parsed = CORE_OPTIONS[s.uses]?.safeParse(s.with);
    if (parsed !== undefined && !parsed.success) {
      for (const i of parsed.error.issues) rep.add(`with ${i.path.join(".") || "(root)"}: ${i.message}`);
    }
    return;
  }
  if (!kinds.actions.has(s.uses)) {
    rep.add(kinds.explain("action", s.uses));
    return;
  }
  if (!templated(s.with)) for (const p of kinds.actionOptions(s.uses, s.with)) rep.add(`with ${p}`);
}

export function checkStepRefs(rep: Report, s: Step, r: Registries): void {
  const own = s.with["agent"];
  if (typeof own === "string") checkAgentRef(rep, own, r);
  const react = Array.isArray(s.with["react"]) ? s.with["react"] : [];
  for (const rule of react) {
    const agent = typeof rule === "object" && rule !== null ? (rule as { agent?: unknown }).agent : undefined;
    if (typeof agent === "string") checkAgentRef(new Report(`${rep.where} react`, rep.problems), agent, r);
  }
  checkRefs(rep, "skill", strings(s.with["skills"]), r.skills);
  checkRefs(rep, "tool", strings(s.with["tools"]), r.tools);
  checkRefs(rep, "mcp", strings(s.with["mcps"]), r.mcps);
}
