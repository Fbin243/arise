import { BUILTIN_TARGETS } from "@arise/sdk/protocol";
import { CORE_EVENT_PREFIX, FREE_EVENT_PREFIX } from "../bus.js";
import type { AgentOverride } from "../config.js";
import { parseSchedule } from "../cron/schedule.js";
import type { KindSets } from "../integrations/set.js";
import { isTemplate, templateProblems } from "../watch/params.js";
import { CORE_OPTIONS, WaitOptionsSchema } from "./action-options.js";
import { aliasMap, applyAgentOverrides } from "./agents.js";
import { type Layer, type Registries, type Registry, RegistryError, loadRegistriesUnchecked } from "./load.js";
import {
  EventRefSchema,
  PollSchema,
  type CronJob,
  type EventRef,
  type PipelineDef,
  type Step,
  type Webhook,
  type WebhookThen,
} from "./schemas.js";

class Report {
  constructor(
    readonly where: string,
    readonly problems: string[],
  ) {}

  add(message: string): void {
    this.problems.push(`${this.where}: ${message}`);
  }
}

function hasCycle(p: PipelineDef): boolean {
  const deps = new Map(p.steps.map((s) => [s.id, s.needs]));
  const state = new Map<string, number>();
  const visit = (id: string): boolean => {
    const st = state.get(id);
    if (st === 1) return true;
    if (st === 2) return false;
    state.set(id, 1);
    const found = (deps.get(id) ?? []).some(visit);
    state.set(id, 2);
    return found;
  };
  return p.steps.some((s) => visit(s.id));
}

function checkRefs<T>(rep: Report, kind: string, names: string[], reg: Registry<T>): void {
  for (const r of names) {
    const e = reg.get(r);
    if (!e) rep.add(`unknown ${kind} "${r}"`);
    else if (!e.enabled) rep.add(`${kind} "${r}" is disabled`);
  }
}

function checkAgentRef(rep: Report, ref: string, r: Registries): void {
  const id = aliasMap(r.agents).get(ref);
  if (id === undefined) rep.add(`unknown agent "${ref}"`);
  else if (!r.agents.get(id)?.enabled) rep.add(`agent "${ref}" is disabled`);
}

function eventKnown(name: string, kinds: KindSets): boolean {
  return kinds.events.has(name) || name.startsWith(CORE_EVENT_PREFIX) || name.startsWith(FREE_EVENT_PREFIX);
}

function templated(v: unknown): boolean {
  return JSON.stringify(v).includes("{{");
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function eventRefsOf(v: unknown): EventRef[] {
  const list = v === undefined ? [] : [v].flat();
  return list.flatMap((item) => {
    const parsed = EventRefSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function checkWait(rep: Report, s: Step, kinds: KindSets | undefined): void {
  if (s.uses !== "wait" || kinds === undefined) return;
  const parsed = WaitOptionsSchema.safeParse(s.with);
  const until = parsed.success ? parsed.data.until : s.with["until"];
  const failOn = parsed.success ? parsed.data.failOn : s.with["failOn"];
  const react = parsed.success ? parsed.data.react : s.with["react"];
  for (const ref of [...eventRefsOf(until), ...eventRefsOf(failOn), ...eventRefsOf(react)]) {
    if (!eventKnown(ref.event, kinds)) rep.add(kinds.explain("event", ref.event));
  }
  const pollRaw = parsed.success ? parsed.data.poll : s.with["poll"];
  const poll = PollSchema.safeParse(pollRaw);
  if (!poll.success) return;
  if (!kinds.probes.has(poll.data.probe)) rep.add(kinds.explain("probe", poll.data.probe));
  else if (!templated(poll.data.with)) for (const p of kinds.probeOptions(poll.data.probe, poll.data.with)) rep.add(`poll.with ${p}`);
}

function checkRecovery(rep: Report, s: Step): void {
  if (s.uses === "approval" && s.maxWaitMin !== undefined) rep.add("approval steps use remindMin (a reminder), not maxWaitMin");
  if (s.uses !== "approval" && s.remindMin !== undefined) rep.add("remindMin only applies to approval steps");
  if (!["wait", "script", "approval"].includes(s.uses) && s.maxWaitMin !== undefined)
    rep.add("maxWaitMin only applies to wait and script steps");
}

function checkAction(rep: Report, s: Step, kinds: KindSets | undefined): void {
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

function checkStepRefs(rep: Report, s: Step, r: Registries): void {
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

export function validatePipeline(p: PipelineDef, r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const s of p.steps) {
    const rep = new Report(`pipeline ${p.id} step ${s.id}`, problems);
    if (ids.has(s.id)) rep.add("duplicate step id");
    ids.add(s.id);
    checkAction(rep, s, kinds);
    checkStepRefs(rep, s, r);
    checkWait(rep, s, kinds);
    checkRecovery(rep, s);
  }
  for (const s of p.steps) {
    const rep = new Report(`pipeline ${p.id} step ${s.id}`, problems);
    for (const n of s.needs) if (!ids.has(n)) rep.add(`needs unknown step "${n}"`);
    for (const rule of [s.on.fail, s.on.revise, s.on.timeout]) {
      if (rule && !ids.has(rule.goto)) rep.add(`goto unknown step "${rule.goto}"`);
    }
  }
  if (p.steps.filter((s) => s.resume).length > 1) problems.push(`pipeline ${p.id}: more than one resume step`);
  if (hasCycle(p)) problems.push(`pipeline ${p.id}: needs form a cycle`);
  return problems;
}

function checkPipelineRef(rep: Report, id: string, r: Registries): void {
  const p = r.pipelines.get(id);
  if (!p) rep.add(`unknown pipeline "${id}"`);
  else if (!p.enabled) rep.add(`pipeline "${id}" is disabled`);
}

function checkDeliver(rep: Report, targets: string[], r: Registries): void {
  for (const t of targets) {
    if (BUILTIN_TARGETS.includes(t)) continue;
    if (r.channels.get(t) === undefined) rep.add(`unknown deliver target "${t}" (use ${BUILTIN_TARGETS.join(", ")} or a channel id)`);
  }
}

function disabledTargets(where: string, targets: string[], r: Registries): string[] {
  return targets
    .filter((t) => r.notifiers.get(t)?.enabled === false)
    .map((t) => `${where}: notifier "${t}" is disabled, deliveries to it are skipped`);
}

export function warnRegistries(r: Registries): string[] {
  const out: string[] = [];
  for (const e of r.cron.values()) if (e.enabled) out.push(...disabledTargets(`cron ${e.id}`, e.value.deliver, r));
  for (const e of r.webhooks.values()) if (e.enabled) out.push(...disabledTargets(`webhook ${e.id}`, e.value.deliver, r));
  return out;
}

function textField(v: Record<string, unknown>, key: string): string | undefined {
  const value = v[key];
  return typeof value === "string" ? value : undefined;
}

function checkCall(
  rep: Report,
  call: { uses: string; options: Record<string, unknown> },
  r: Registries,
  kinds: KindSets | undefined,
): void {
  const { uses, options } = call;
  if (uses === "wait" || uses === "approval") {
    rep.add(`action "${uses}" is unavailable from then`);
    return;
  }
  if (kinds !== undefined && !kinds.actions.has(uses)) {
    rep.add(kinds.explain("action", uses));
    return;
  }
  if (uses === "pipeline.start") {
    const pipeline = textField(options, "pipeline");
    if (pipeline !== undefined) checkPipelineRef(rep, pipeline, r);
    return;
  }
  if (uses === "agent") {
    const agent = textField(options, "agent");
    if (agent !== undefined) checkAgentRef(rep, agent, r);
    checkRefs(rep, "skill", strings(options["skills"]), r.skills);
    return;
  }
  if (uses === "event.emit") {
    const event = textField(options, "event");
    if (kinds !== undefined && event !== undefined && !eventKnown(event, kinds)) rep.add(kinds.explain("event", event));
    return;
  }
  if (uses === "cron.run") {
    const cron = textField(options, "cron");
    if (cron === undefined) return;
    const target = r.cron.get(cron);
    if (target === undefined) rep.add(`unknown cron job "${cron}"`);
    else if (isTemplate(target.value)) rep.add(`cron job "${cron}" runs as watch instances and cannot be triggered directly`);
  }
}

export function validateCron(c: CronJob, r: Registries, kinds?: KindSets): string[] {
  const rep = new Report(`cron ${c.id}`, []);
  if (c.schedule !== undefined) {
    const parsed = parseSchedule(c.schedule, c.timezone);
    if (!parsed.ok) rep.add(parsed.error);
  }
  checkCall(rep, { uses: c.then.uses, options: c.then.with }, r, kinds);
  rep.problems.push(...templateProblems(c));
  checkDeliver(rep, c.deliver, r);
  return rep.problems;
}

function checkThen(rep: Report, a: WebhookThen, r: Registries, kinds: KindSets | undefined): void {
  checkCall(rep, { uses: a.uses, options: a.with }, r, kinds);
}

export function validateWebhook(w: Webhook, r: Registries, kinds?: KindSets): string[] {
  const rep = new Report(`webhook ${w.id}`, []);
  const needsSecret = (w.verify !== undefined && "kind" in w.verify) || (w.signature !== undefined && w.signature !== "none");
  if (needsSecret && (w.secret ?? "") === "") rep.add("signature needs secret ($" + "{KEY} or an env var name)");
  if (w.verify !== undefined && w.signature !== undefined) rep.add("use either signature or verify, not both");
  if (w.deliverOnly && (w.prompt ?? "") === "") rep.add("deliverOnly needs a prompt template");
  if (w.deliverOnly && w.deliver.length === 0) rep.add("deliverOnly needs deliver targets");
  if (kinds !== undefined) {
    if (w.parser !== undefined && !kinds.providers.has(w.parser)) rep.add(kinds.explain("webhook provider", w.parser));
    if (w.verify !== undefined && "provider" in w.verify && !kinds.providers.has(w.verify.provider)) {
      rep.add(kinds.explain("webhook provider", w.verify.provider));
    }
  }
  checkDeliver(rep, w.deliver, r);
  for (const a of w.then) checkThen(rep, a, r, kinds);
  return rep.problems;
}

function checkAgents(r: Registries, problems: string[]): void {
  const seen = new Map<string, string>();
  for (const e of r.agents.values()) {
    for (const a of e.value.aliases) {
      const owner = seen.get(a);
      if (owner !== undefined || (r.agents.has(a) && a !== e.id))
        problems.push(`agent ${e.id}: alias "${a}" already used by ${owner ?? a}`);
      seen.set(a, e.id);
    }
    const rep = new Report(`agent ${e.id}`, problems);
    checkRefs(rep, "skill", e.value.skills, r.skills);
    checkRefs(rep, "tool", e.value.runtimeOptions.opencode.tools, r.tools);
    checkRefs(rep, "mcp", e.value.mcps, r.mcps);
  }
}

export function validateRegistries(r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  checkAgents(r, problems);
  for (const e of r.pipelines.values()) if (e.enabled) problems.push(...validatePipeline(e.value, r, kinds));
  for (const e of r.cron.values()) if (e.enabled) problems.push(...validateCron(e.value, r, kinds));
  for (const e of r.webhooks.values()) if (e.enabled) problems.push(...validateWebhook(e.value, r, kinds));
  return problems;
}

export function loadRegistries(layers: Layer[], overrides: Record<string, AgentOverride> = {}, kinds?: KindSets): Registries {
  const { registries, problems } = loadRegistriesUnchecked(layers);
  const merged = { ...registries, agents: applyAgentOverrides(registries.agents, overrides) };
  const all = [...problems, ...validateRegistries(merged, kinds)];
  if (all.length > 0) throw new RegistryError(all);
  return merged;
}
