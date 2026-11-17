import type { Entry, Trigger } from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { renderPrompt, type ScheduledTrigger } from "./scheduler.js";

export function repoMatches(rt: RepoRuntime, ref: string): boolean {
  return rt.id === ref || rt.name === ref || rt.path === ref;
}

export function appliesTo(rt: RepoRuntime, e: Entry<Trigger>, needsRepo: boolean): boolean {
  if (!e.enabled) return false;
  if (e.value.repo !== undefined) return repoMatches(rt, e.value.repo);
  return e.source === "project" || !needsRepo;
}

export function scheduledTriggers(engine: Engine): ScheduledTrigger[] {
  const out: ScheduledTrigger[] = [];
  for (const rt of engine.repos.values()) {
    for (const e of rt.pipeline.registries.triggers.values()) {
      if (e.value.kind !== "schedule" || !appliesTo(rt, e, true)) continue;
      out.push({ key: `${rt.id}:${e.id}`, repoId: rt.id, repoName: rt.name, source: e.source, trigger: e.value });
    }
  }
  return out;
}

export async function fireScheduled(engine: Engine, st: ScheduledTrigger, at: number): Promise<string> {
  const vars = {
    date: new Date(at).toISOString().slice(0, 10),
    time: new Date(at).toISOString(),
    trigger: st.trigger.id,
    repo: st.repoName,
  };
  const prompt = renderPrompt(st.trigger.prompt, { title: `${st.trigger.id} ${vars.date}`, ...vars });
  return engine.quest(st.repoId, prompt, st.trigger.planMode, st.trigger.pipeline);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}

function rec(v: unknown): Record<string, unknown> {
  return isRecord(v) ? v : {};
}

export function eventVars(event: string, payload: unknown): Record<string, string> {
  const p = rec(payload);
  const subject = rec(p.pull_request ?? p.issue);
  const label = rec(p.label);
  const ref = str(p.ref);
  const base = rec(rec(p.pull_request).base);
  return {
    event,
    action: str(p.action),
    repo: str(rec(p.repository).full_name),
    number: str(subject.number ?? p.number),
    title: str(subject.title) || `${event} ${str(p.action)}`.trim(),
    body: str(subject.body),
    url: str(subject.html_url),
    label: str(label.name),
    sender: str(rec(p.sender).login),
    ref,
    branch: ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : str(base.ref),
  };
}

export function triggerMatches(t: Trigger, vars: Record<string, string>): boolean {
  const ev = t.event;
  if (t.kind !== "webhook" || ev === undefined || ev.name !== vars.event) return false;
  if (ev.action !== undefined && ev.action !== vars.action) return false;
  if (ev.label !== undefined && ev.label !== vars.label) return false;
  return ev.branch === undefined || ev.branch === vars.branch;
}

export async function dispatchWebhookTriggers(engine: Engine, repoPath: string, event: string, payload: unknown): Promise<string[]> {
  const rt = engine.repoByPath(repoPath);
  if (rt === undefined) return [];
  const vars = eventVars(event, payload);
  const started: string[] = [];
  for (const e of rt.pipeline.registries.triggers.values()) {
    if (!appliesTo(rt, e, false) || !triggerMatches(e.value, vars)) continue;
    started.push(await engine.quest(rt.id, renderPrompt(e.value.prompt, vars), e.value.planMode, e.value.pipeline));
  }
  return started;
}
