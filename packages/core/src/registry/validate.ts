import type { AgentOverride } from "../config.js";
import { CORE_EVENT_PREFIX, FREE_EVENT_PREFIX } from "../bus.js";
import { parseDuration, parseSchedule } from "../cron/schedule.js";
import type { KindSets } from "../integrations/set.js";
import { type Layer, type Registries, type Registry, RegistryError, loadRegistriesUnchecked } from "./load.js";
import { BUILTIN_TARGETS, NOTIFY_KINDS } from "@arise/sdk";
import { resolveEvery, resolveParams } from "../watch/params.js";
import {
  type Bot,
  BotSchema,
  type CronJob,
  type EventRef,
  type Notifier,
  type PipelineDef,
  type Step,
  type Watcher,
  type Webhook,
} from "./schemas.js";

export type { KindSets };

export function aliasMap(bots: Registry<Bot>): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of bots.values()) {
    m.set(e.id, e.id);
    for (const a of e.value.aliases) if (!m.has(a)) m.set(a, e.id);
  }
  return m;
}

export function resolveBotId(bots: Registry<Bot>, ref: string): string | undefined {
  return aliasMap(bots).get(ref);
}

export function applyAgentOverrides(bots: Registry<Bot>, overrides: Record<string, AgentOverride>): Registry<Bot> {
  const out: Registry<Bot> = new Map([...bots].map(([k, v]) => [k, { ...v, value: { ...v.value } }]));
  const aliases = aliasMap(bots);
  for (const [key, over] of Object.entries(overrides)) {
    const id = aliases.get(key) ?? key;
    const prev = out.get(id);
    const merged = BotSchema.safeParse({ ...(prev?.value ?? {}), ...over, id });
    if (!merged.success) continue;
    out.set(id, { id, source: "project", path: prev?.path ?? "config.yaml", enabled: merged.data.enabled, value: merged.data });
  }
  return out;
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

function checkRefs<T>(where: string, kind: string, refs: string[], reg: Registry<T>, problems: string[]): void {
  for (const r of refs) {
    const e = reg.get(r);
    if (!e) problems.push(`${where}: unknown ${kind} "${r}"`);
    else if (!e.enabled) problems.push(`${where}: ${kind} "${r}" is disabled`);
  }
}

function checkBot(where: string, s: Step, r: Registries, aliases: Map<string, string>, problems: string[]): void {
  if (s.kind === "agent" && s.bot === undefined) problems.push(`${where}: kind ${s.kind} needs a bot`);
  if (s.bot === undefined) return;
  checkBotRef(where, s.bot, r, aliases, problems);
}

function checkBotRef(where: string, ref: string, r: Registries, aliases: Map<string, string>, problems: string[]): void {
  const id = aliases.get(ref);
  if (id === undefined) problems.push(`${where}: unknown bot "${ref}"`);
  else if (!r.bots.get(id)?.enabled) problems.push(`${where}: bot "${ref}" is disabled`);
}

function eventKnown(name: string, kinds: KindSets): boolean {
  return kinds.events.has(name) || name.startsWith(CORE_EVENT_PREFIX) || name.startsWith(FREE_EVENT_PREFIX);
}

function refs(v: EventRef | EventRef[] | undefined): EventRef[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function checkWait(where: string, s: Step, kinds: KindSets | undefined, problems: string[]): void {
  const waits = s.kind === "wait";
  const extras = [s.until, s.failOn, s.poll].some((v) => v !== undefined) || s.react.length > 0;
  if (!waits) {
    if (extras) problems.push(`${where}: until, failOn, poll and react are only valid on kind wait`);
    return;
  }
  if (refs(s.until).length === 0) problems.push(`${where}: kind wait needs until: { event, match }`);
  if (s.poll !== undefined && parseDuration(s.poll.every) === null)
    problems.push(`${where}: poll.every "${s.poll.every}" is not a duration like 60s or 5m`);
  if (kinds === undefined) return;
  const all = [...refs(s.until), ...refs(s.failOn), ...s.react];
  for (const ref of all) if (!eventKnown(ref.event, kinds)) problems.push(`${where}: ${kinds.explain("event", ref.event)}`);
  if (s.poll !== undefined && !kinds.probes.has(s.poll.probe)) problems.push(`${where}: ${kinds.explain("probe", s.poll.probe)}`);
  if (s.poll !== undefined && kinds.probes.has(s.poll.probe) && !templated(s.poll.with)) {
    for (const p of kinds.probeOptions(s.poll.probe, s.poll.with)) problems.push(`${where}: poll.with ${p}`);
  }
}

function templated(v: unknown): boolean {
  return JSON.stringify(v).includes("{{");
}

function checkScript(where: string, s: Step, problems: string[]): void {
  const extras =
    s.run !== undefined || s.args.length > 0 || Object.keys(s.env).length > 0 || s.timeoutSec !== undefined || s.every !== undefined;
  if (s.kind !== "script") {
    if (extras) problems.push(`${where}: run, args, env, timeoutSec and every are only valid on kind script`);
    return;
  }
  if ((s.run ?? "").trim() === "") problems.push(`${where}: kind script needs run`);
  if (s.every !== undefined && parseDuration(s.every) === null)
    problems.push(`${where}: every "${s.every}" is not a duration like 60s or 5m`);
}

function checkRecovery(where: string, s: Step, problems: string[]): void {
  if (s.kind === "approval" && s.maxWaitMin !== undefined)
    problems.push(`${where}: approval steps use remindMin (a reminder), not maxWaitMin`);
  if (s.kind !== "approval" && s.remindMin !== undefined) problems.push(`${where}: remindMin only applies to approval steps`);
  if (!["wait", "script"].includes(s.kind) && s.maxWaitMin !== undefined && s.kind !== "approval") {
    problems.push(`${where}: maxWaitMin only applies to wait and script steps`);
  }
}

function checkKind(where: string, s: Step, kinds: KindSets | undefined, problems: string[]): void {
  if (s.watchers !== undefined) {
    problems.push(
      `${where}: watchers: on steps is not supported; start one bound to the quest (arise watch add --quest) or use wait.until / wait.poll; see docs/scripts.md`,
    );
  }
  if (s.kind === "pipeline") {
    problems.push(`${where}: kind "pipeline" (sub-pipelines) is not supported yet`);
    return;
  }
  if (kinds === undefined) return;
  if (!kinds.steps.has(s.kind)) problems.push(`${where}: ${kinds.explain("step kind", s.kind)}`);
  else if (!templated(s.with)) for (const p of kinds.stepOptions(s.kind, s.with)) problems.push(`${where}: with ${p}`);
}

export function validatePipeline(p: PipelineDef, r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const aliases = aliasMap(r.bots);
  for (const s of p.steps) {
    const where = `pipeline ${p.id} step ${s.id}`;
    if (ids.has(s.id)) problems.push(`${where}: duplicate step id`);
    checkKind(where, s, kinds, problems);
    ids.add(s.id);
    checkBot(where, s, r, aliases, problems);
    checkRefs(where, "skill", s.skills, r.skills, problems);
    checkRefs(where, "tool", s.tools, r.tools, problems);
    checkRefs(where, "mcp", s.mcps, r.mcps, problems);
    checkWait(where, s, kinds, problems);
    checkScript(where, s, problems);
    checkRecovery(where, s, problems);
    for (const rule of s.react) checkBotRef(`${where} react`, rule.bot, r, aliases, problems);
  }
  for (const s of p.steps) {
    const where = `pipeline ${p.id} step ${s.id}`;
    for (const n of s.needs) if (!ids.has(n)) problems.push(`${where}: needs unknown step "${n}"`);
    for (const rule of [s.on.fail, s.on.changes, s.on.timeout]) {
      if (rule && !ids.has(rule.goto)) problems.push(`${where}: goto unknown step "${rule.goto}"`);
    }
  }
  if (p.steps.filter((s) => s.resume).length > 1) problems.push(`pipeline ${p.id}: more than one resume step`);
  if (hasCycle(p)) problems.push(`pipeline ${p.id}: needs form a cycle`);
  return problems;
}

function checkPipelineRef(where: string, id: string, r: Registries, problems: string[]): void {
  const p = r.pipelines.get(id);
  if (!p) problems.push(`${where}: unknown pipeline "${id}"`);
  else if (!p.enabled) problems.push(`${where}: pipeline "${id}" is disabled`);
}

function checkDeliver(where: string, targets: string[], r: Registries, problems: string[]): void {
  for (const t of targets) {
    if (BUILTIN_TARGETS.includes(t)) continue;
    const n = r.notifiers.get(t);
    if (n === undefined) problems.push(`${where}: unknown deliver target "${t}" (use ${BUILTIN_TARGETS.join(", ")} or a notifier id)`);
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

export function validateCron(c: CronJob, r: Registries, _kinds?: KindSets): string[] {
  const where = `cron ${c.id}`;
  const problems: string[] = [];
  if (c.schedule !== undefined) {
    const parsed = parseSchedule(c.schedule, c.timezone);
    if (!parsed.ok) problems.push(`${where}: ${parsed.error}`);
  }
  const a = c.action;
  if (a.kind === "pipeline") checkPipelineRef(where, a.pipeline, r, problems);
  if (a.kind === "agent") {
    checkBotRef(where, a.bot, r, aliasMap(r.bots), problems);
    checkRefs(where, "skill", a.skills, r.skills, problems);
  }
  checkDeliver(where, c.deliver, r, problems);
  return problems;
}

export function validateNotifier(n: Notifier): string[] {
  const where = `notifier ${n.id}`;
  const unknown = n.events.filter((e) => !(NOTIFY_KINDS as readonly string[]).includes(e));
  return unknown.map((e) => `${where}: unknown event kind "${e}"`);
}

export function validateWatcher(w: Watcher, r: Registries): string[] {
  const where = `watcher ${w.id}`;
  const problems: string[] = [];
  const every = resolveEvery(w.every);
  if (!every.ok) problems.push(`${where}: ${every.error}`);
  const names = w.params.map((p) => p.name);
  for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) problems.push(`${where}: duplicate param "${n}"`);
  w.background.forEach((b, i) => {
    const resolved = resolveParams(w, b.params);
    if (!resolved.ok) problems.push(`${where}: background[${String(i)}]: ${resolved.error}`);
    const own = b.every === undefined ? undefined : resolveEvery(b.every);
    if (own !== undefined && !own.ok) problems.push(`${where}: background[${String(i)}]: ${own.error}`);
  });
  checkDeliver(where, w.deliver, r, problems);
  return problems;
}

function checkWebhookAction(
  where: string,
  a: Webhook["actions"][number],
  r: Registries,
  kinds: KindSets | undefined,
  problems: string[],
): void {
  if ("emit" in a && kinds !== undefined && !eventKnown(a.emit, kinds)) problems.push(`${where}: ${kinds.explain("event", a.emit)}`);
  if ("pipeline" in a) checkPipelineRef(where, a.pipeline, r, problems);
  if ("cron" in a && !r.cron.has(a.cron)) problems.push(`${where}: unknown cron job "${a.cron}"`);
  if ("agent" in a) {
    checkBotRef(where, a.agent, r, aliasMap(r.bots), problems);
    checkRefs(where, "skill", a.skills, r.skills, problems);
  }
}

export function validateWebhook(w: Webhook, r: Registries, kinds?: KindSets): string[] {
  const where = `webhook ${w.id}`;
  const problems: string[] = [];
  const needsSecret = (w.verify !== undefined && "kind" in w.verify) || (w.signature !== undefined && w.signature !== "none");
  if (needsSecret && (w.secret ?? "") === "") problems.push(`${where}: signature needs secret (\${KEY} or an env var name)`);
  if (w.verify !== undefined && w.signature !== undefined) problems.push(`${where}: use either signature or verify, not both`);
  if (w.deliverOnly && (w.prompt ?? "") === "") problems.push(`${where}: deliverOnly needs a prompt template`);
  if (w.deliverOnly && w.deliver.length === 0) problems.push(`${where}: deliverOnly needs deliver targets`);
  if (kinds !== undefined) {
    if (w.parser !== undefined && !kinds.providers.has(w.parser)) problems.push(`${where}: ${kinds.explain("webhook provider", w.parser)}`);
    if (w.verify !== undefined && "provider" in w.verify && !kinds.providers.has(w.verify.provider)) {
      problems.push(`${where}: ${kinds.explain("webhook provider", w.verify.provider)}`);
    }
  }
  checkDeliver(where, w.deliver, r, problems);
  for (const a of w.actions) checkWebhookAction(where, a, r, kinds, problems);
  return problems;
}

export function validateRegistries(r: Registries, kinds?: KindSets): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const e of r.bots.values()) {
    for (const a of e.value.aliases) {
      const owner = seen.get(a);
      if (owner !== undefined || (r.bots.has(a) && a !== e.id)) problems.push(`bot ${e.id}: alias "${a}" already used by ${owner ?? a}`);
      seen.set(a, e.id);
    }
    const where = `bot ${e.id}`;
    checkRefs(where, "skill", e.value.skills, r.skills, problems);
    checkRefs(where, "tool", e.value.tools, r.tools, problems);
    checkRefs(where, "mcp", e.value.mcps, r.mcps, problems);
  }
  for (const e of r.pipelines.values()) if (e.enabled) problems.push(...validatePipeline(e.value, r, kinds));
  for (const e of r.cron.values()) if (e.enabled) problems.push(...validateCron(e.value, r, kinds));
  for (const e of r.webhooks.values()) if (e.enabled) problems.push(...validateWebhook(e.value, r, kinds));
  for (const e of r.notifiers.values()) if (e.enabled) problems.push(...validateNotifier(e.value));
  for (const e of r.watchers.values()) if (e.enabled) problems.push(...validateWatcher(e.value, r));
  return problems;
}

export function loadRegistries(layers: Layer[], overrides: Record<string, AgentOverride> = {}, kinds?: KindSets): Registries {
  const { registries, problems } = loadRegistriesUnchecked(layers);
  const merged = { ...registries, bots: applyAgentOverrides(registries.bots, overrides) };
  const all = [...problems, ...validateRegistries(merged, kinds)];
  if (all.length > 0) throw new RegistryError(all);
  return merged;
}
