import { BUILTIN_TARGETS } from "@arise/sdk/protocol";
import type { AgentOverride } from "./schemas/config.js";
import { parseSchedule } from "../cron/schedule.js";
import type { KindSets } from "../modules/set.js";
import { isTemplate, templateProblems } from "../watch/params.js";
import { agentOf, applyAgentOverrides } from "./agents.js";
import type { CronJob } from "./schemas/cron.js";
import type { Webhook } from "./schemas/webhook.js";
import { type Layer, type Registries, RegistryError, loadRegistriesUnchecked } from "./load.js";
import { shellPermissionWarnings } from "./shell-permissions.js";
import { Report } from "./report.js";
import type { PipelineDef } from "./schemas/pipeline.js";
import { capsOfRuntime, runtimeProblems } from "../runtime/capabilities.js";
import { checkAction, checkAgentRef, checkRecovery, checkRefs, checkStepRefs, checkWait, eventKnown, strings } from "./validate-steps.js";
import { CORE_OPTIONS, WaitOptionsSchema } from "./action-options.js";
import { optionProblems } from "./options-validation.js";
import { templated } from "./validate-steps.js";
import { locateProblems } from "./semantic.js";
import { agentToolWarnings, deprecatedChannelWarnings } from "./warnings.js";
import { callCycles, checkFlow } from "./validate-flow.js";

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

function checkWaitCalls(rep: Report, s: PipelineDef["steps"][number], r: Registries, kinds: KindSets | undefined): void {
  const wait = s.uses === "wait" ? WaitOptionsSchema.safeParse(s.with) : undefined;
  if (!wait?.success) return;
  wait.data.triggers.forEach((trigger, index) =>
    checkCall(
      rep,
      { uses: trigger.then.uses, options: trigger.then.with, path: `with.triggers.${index}.then.with`, scoped: true },
      r,
      kinds,
    ),
  );
}

function checkEdges(rep: Report, s: PipelineDef["steps"][number], ids: Set<string>): void {
  for (const n of s.needs) if (!ids.has(n)) rep.add(`needs unknown step "${n}"`);
  for (const rule of [s.on.fail, s.on.revise, s.on.timeout]) {
    if (rule && !ids.has(rule.goto)) rep.add(`goto unknown step "${rule.goto}"`);
  }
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
    checkWait(rep, s, kinds, r);
    checkWaitCalls(rep, s, r, kinds);
    checkRecovery(rep, s);
  }
  for (const s of p.steps) checkEdges(new Report(`pipeline ${p.id} step ${s.id}`, problems), s, ids);
  checkFlow(problems, p, r, kinds);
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
    .filter((t) => r.channels.get(t)?.enabled === false)
    .map((t) => `${where}: channel "${t}" is disabled, deliveries to it are skipped`);
}

export function warnRegistries(r: Registries, extra: { runtimeToggles?: ReadonlySet<string> } = {}): string[] {
  const out: string[] = [];
  for (const e of r.cron.values()) if (e.enabled) out.push(...disabledTargets(`cron ${e.id}`, e.value.deliver, r));
  for (const e of r.webhooks.values()) if (e.enabled) out.push(...disabledTargets(`webhook ${e.id}`, e.value.deliver, r));
  out.push(...deprecatedChannelWarnings(r));
  if (extra.runtimeToggles !== undefined) out.push(...agentToolWarnings(r, extra.runtimeToggles));
  out.push(...shellPermissionWarnings(r));
  return out;
}

function textField(v: Record<string, unknown>, key: string): string | undefined {
  const value = v[key];
  return typeof value === "string" && !templated(value) ? value : undefined;
}

function unavailableFromThen(uses: string, scoped: boolean): string | undefined {
  if (uses === "wait.resolve" && !scoped) return "wait.resolve is only available from an attempt-bound trigger";
  if (uses === "wait" || uses === "approval") return `action "${uses}" is unavailable from then`;
  if (uses === "pipeline.call") {
    return "pipeline.call needs a parent quest and is unavailable from then; use pipeline.start to start a quest from an event";
  }
  return undefined;
}

function checkCall(
  rep: Report,
  call: { uses: string; options: Record<string, unknown>; path?: string; scoped?: boolean },
  r: Registries,
  kinds: KindSets | undefined,
): void {
  const { uses, options } = call;
  const unavailable = unavailableFromThen(uses, call.scoped === true);
  if (unavailable !== undefined) {
    rep.add(unavailable);
    return;
  }
  if (kinds !== undefined && !kinds.actions.has(uses)) {
    rep.add(kinds.explain("action", uses));
    return;
  }
  const problems = kinds === undefined ? optionProblems(CORE_OPTIONS[uses], options, true) : kinds.actionOptions(uses, options, true);
  for (const problem of problems) rep.add(`${call.path ?? "then.with"} ${problem}`);
  checkCallRefs(rep, call, r, kinds);
}

function checkCallRefs(
  rep: Report,
  { uses, options }: { uses: string; options: Record<string, unknown> },
  r: Registries,
  kinds: KindSets | undefined,
): void {
  switch (uses) {
    case "pipeline.start": {
      const pipeline = textField(options, "pipeline");
      if (pipeline !== undefined) checkPipelineRef(rep, pipeline, r);
      return;
    }
    case "agent": {
      const agent = textField(options, "agent");
      if (agent !== undefined) checkAgentRef(rep, agent, r);
      checkRefs(rep, "skill", strings(options["skills"]), r.skills);
      return;
    }
    case "event.emit": {
      const event = textField(options, "event");
      if (kinds !== undefined && event !== undefined && !eventKnown(event, kinds)) rep.add(kinds.explain("event", event));
      return;
    }
    case "cron.run":
      checkCronRef(rep, textField(options, "cron"), r);
      return;
    default:
      return;
  }
}

function checkCronRef(rep: Report, cron: string | undefined, r: Registries): void {
  if (cron === undefined) return;
  const target = r.cron.get(cron);
  if (target === undefined) rep.add(`unknown cron job "${cron}"`);
  else if (isTemplate(target.value)) rep.add(`cron job "${cron}" runs as watch instances and cannot be triggered directly`);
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

function checkProviders(rep: Report, w: Webhook, kinds: KindSets): void {
  if (w.parser !== undefined && !isScriptRef(w.parser) && !kinds.providers.has(w.parser)) {
    rep.add(kinds.explain("webhook provider", w.parser));
  }
  if (w.verify !== undefined && "provider" in w.verify && !kinds.providers.has(w.verify.provider)) {
    rep.add(kinds.explain("webhook provider", w.verify.provider));
  }
}

export function validateWebhook(w: Webhook, r: Registries, kinds?: KindSets): string[] {
  const rep = new Report(`webhook ${w.id}`, []);
  const needsSecret = (w.verify !== undefined && "kind" in w.verify) || w.signature !== undefined;
  if (needsSecret && (w.secret ?? "") === "") rep.add("verify needs a secret (the name of an environment variable)");
  if (w.deliverOnly && (w.prompt ?? "") === "") rep.add("deliverOnly needs a prompt template");
  if (w.deliverOnly && w.deliver.length === 0) rep.add("deliverOnly needs deliver targets");
  if (kinds !== undefined) checkProviders(rep, w, kinds);
  checkDeliver(rep, w.deliver, r);
  w.then.forEach((a, index) => checkCall(rep, { uses: a.uses, options: a.with, path: `then.${index}.with` }, r, kinds));
  return rep.problems;
}

const SCRIPT_REF = /\/|\.(?:sh|bash|py|ts|js|mjs|cjs|rb|pl)$/;

export function isScriptRef(parser: string): boolean {
  return SCRIPT_REF.test(parser);
}

function checkAgents(r: Registries, problems: string[], requireModel: boolean): void {
  const seen = new Map<string, string>();
  for (const e of r.agents.values()) {
    if (requireModel && e.enabled && e.value.model === undefined) problems.push(`agent ${e.id} needs a model: set model in config.yaml`);
    for (const a of e.value.aliases) {
      const owner = seen.get(a);
      if (owner !== undefined || (r.agents.has(a) && a !== e.id))
        problems.push(`agent ${e.id}: alias "${a}" already used by ${owner ?? a}`);
      seen.set(a, e.id);
    }
    const rep = new Report(`agent ${e.id}`, problems);
    checkRefs(rep, "skill", e.value.skills, r.skills);
    checkRefs(rep, "mcp", e.value.mcps, r.mcps);
    problems.push(...runtimeProblems(e.value, capsOfRuntime(e.value.runtime)));
  }
}

function checkStructuredOutput(p: PipelineDef, r: Registries, problems: string[]): void {
  for (const s of p.steps) {
    if (s.uses !== "agent" || s.with["outputs"] === undefined) continue;
    const ref = s.with["agent"];
    if (typeof ref !== "string") continue;
    const agent = agentOf(r.agents, ref);
    if (agent === undefined) continue;
    const caps = capsOfRuntime(agent.runtime);
    if (caps !== undefined && !caps.structuredOutput) {
      problems.push(`pipeline ${p.id} step ${s.id}: runtime ${agent.runtime} does not support structuredOutput`);
    }
  }
}

export function validateRegistries(r: Registries, kinds?: KindSets, options: { requireModel?: boolean } = {}): string[] {
  const problems: string[] = [];
  checkAgents(r, problems, options.requireModel !== false);
  for (const e of r.pipelines.values()) {
    if (!e.enabled) continue;
    problems.push(...validatePipeline(e.value, r, kinds));
    checkStructuredOutput(e.value, r, problems);
  }
  for (const e of r.cron.values()) if (e.enabled) problems.push(...validateCron(e.value, r, kinds));
  for (const e of r.webhooks.values()) if (e.enabled) problems.push(...validateWebhook(e.value, r, kinds));
  checkThenRegistries(r, kinds, problems);
  problems.push(...callCycles(r));
  return problems;
}

function checkThenRegistries(r: Registries, kinds: KindSets | undefined, problems: string[]): void {
  for (const kind of ["triggers", "watchers"] as const) {
    for (const entry of r[kind].values()) {
      if (!entry.enabled || entry.value.then === undefined) continue;
      const rep = new Report(`${kind.slice(0, -1)} ${entry.id}`, problems);
      checkCall(rep, { uses: entry.value.then.uses, options: entry.value.then.with }, r, kinds);
    }
  }
}

export function loadRegistries(
  layers: Layer[],
  overrides: Record<string, AgentOverride> = {},
  kinds?: KindSets,
  model?: string,
): Registries {
  const { registries, problems, diagnostics } = loadRegistriesUnchecked(layers);
  const merged = { ...registries, agents: applyAgentOverrides(registries.agents, overrides, model) };
  const semantic = validateRegistries(merged, kinds);
  const all = [...problems, ...semantic];
  if (all.length > 0) throw new RegistryError(all, [...diagnostics, ...locateProblems(semantic, merged)]);
  return merged;
}
