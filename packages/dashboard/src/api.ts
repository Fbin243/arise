import { asRecord, asString, asStrings } from "./json";
import type * as T from "./apiTypes";

export interface PrView {
  number: number;
  url: string;
  ci_state: string;
  approved: number;
  changes_requested: number;
  conflict: number;
}

export interface Quest {
  id: string;
  repoId: string;
  title: string;
  branch: string | null;
  slug: string | null;
  stage: string;
  activity: string;
  status: string;
  lane: Lane;
  needsHumanReason: string | null;
  planState: string;
  planText: string | null;
  pendingQuestions: string | null;
  questions: PlanQuestion[];
  questionRounds: number;
  revisionRounds: number;
  fixLoops: number;
  costUsd: number;
  pr: PrView | null;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
}

export type Lane = "needs_you" | "working" | "in_review" | "ready_to_merge" | "cleared";

export interface PlanQuestion {
  number: number;
  text: string;
  options: { key: string; label: string }[];
  recommended: string | null;
}

export interface QuestDetail extends Quest {
  prompt: string;
  worktree: string | null;
  sessionId: string | null;
  events: { id: string; kind: string; detail: string; ts: number }[];
  costs: { agent: string; usd: number; tokens: number; runs: number }[];
  verify: { ok: number; summary: string; created_at: number }[];
  pipeline: string;
  steps: T.QuestStep[];
}

export interface Repo {
  id: string;
  path: string;
  name: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly problems: string[];

  constructor(message: string, status: number, problems: string[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.problems = problems;
  }
}

export function errorFrom(status: number, data: unknown): ApiError {
  const body = asRecord(data);
  const message = asString(body.error, `HTTP ${status}`);
  return new ApiError(message, status, asStrings(body.problems));
}

export function problemsOf(err: unknown): string[] {
  if (err instanceof ApiError) return err.problems.length > 0 ? err.problems : [err.message];
  return [err instanceof Error ? err.message : "unknown error"];
}

export function scopeQuery(scope: T.Scope): string {
  const params = new URLSearchParams();
  const project = scope.scope === "project" && scope.repo !== null;
  params.set("scope", project ? "project" : "user");
  if (scope.repo !== null) params.set("repo", scope.repo);
  return `?${params.toString()}`;
}

export function repoQuery(repo: string | null): string {
  return repo === null ? "" : `?repo=${encodeURIComponent(repo)}`;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw errorFrom(res.status, data);
  return data as T;
}

export interface ModelsView {
  settings: { agent: string; role: string; model: string; overridden: boolean }[];
  available: { ref: string; provider: string; name: string }[];
}

export interface Provider {
  id: string;
  name: string;
  connected: boolean;
  methods: { id: string; kind: string; label: string }[];
}

export interface OauthAttempt {
  attemptId: string;
  url: string;
  instructions: string;
  needsCode: boolean;
}

export type TranscriptEntry =
  | { kind: "prompt"; ts: number; text: string; truncated: boolean }
  | { kind: "text"; ts: number; text: string; truncated: boolean }
  | { kind: "reasoning"; ts: number; text: string; truncated: boolean }
  | {
      kind: "tool";
      ts: number;
      name: string;
      summary: string;
      input: string;
      output: string;
      status: "completed" | "error" | "running";
      truncated: boolean;
    }
  | { kind: "error"; ts: number; text: string };

export interface TranscriptSession {
  sessionId: string;
  agent: string;
  title: string;
  created: number;
  cost: number;
  entries: TranscriptEntry[];
}

export const api = {
  transcript: (id: string) => call<{ sessions: TranscriptSession[] }>("GET", `/quests/${id}/transcript`),
  models: () => call<ModelsView>("GET", "/models"),
  setModel: (agent: string, model: string) => call<{ message: string }>("POST", "/models", { agent, model }),
  resetModels: () => call<{ message: string }>("POST", "/models/reset"),
  providers: () => call<Provider[]>("GET", "/providers"),
  connectKey: (id: string, key: string) => call("POST", `/providers/${id}/key`, { key }),
  startOauth: (id: string, methodId: string) => call<OauthAttempt>("POST", `/providers/${id}/oauth`, { methodId }),
  oauthStatus: (id: string, attempt: string) => call<{ status: string; message?: string }>("GET", `/providers/${id}/oauth/${attempt}`),
  completeOauth: (id: string, attempt: string, code: string) => call("POST", `/providers/${id}/oauth/${attempt}/complete`, { code }),
  quests: () => call<Quest[]>("GET", "/quests"),
  quest: (id: string) => call<QuestDetail>("GET", `/quests/${id}`),
  repos: () => call<Repo[]>("GET", "/repos"),
  health: () => call<{ ok: boolean; stop: boolean }>("GET", "/health"),
  start: (repo: string, prompt: string, planMode: string, pipeline?: string) =>
    call<{ id: string }>("POST", "/quests", { repo, prompt, planMode, pipeline }),
  answer: (id: string, text: string) => call("POST", `/quests/${id}/answer`, { text }),
  feedback: (id: string, text: string) => call("POST", `/quests/${id}/feedback`, { text }),
  act: (id: string, action: "approve" | "reject" | "stop" | "retry") => call("POST", `/quests/${id}/${action}`),
  resumeQuest: (id: string, text: string) => call("POST", `/quests/${id}/resume`, { text }),
  steer: (id: string, text: string) => call("POST", `/quests/${id}/steer`, { text }),
  stopAll: () => call("POST", "/stop"),
  resume: () => call("POST", "/resume"),
  registryList: (kind: T.RegistryKind, repo: string | null) => call<T.RegistryListView>("GET", `/${kind}${repoQuery(repo)}`),
  registryGet: (kind: T.RegistryKind, id: string, repo: string | null) =>
    call<T.EntryDetail>("GET", `/${kind}/${encodeURIComponent(id)}${repoQuery(repo)}`),
  registrySave: (kind: T.RegistryKind, id: string, scope: T.Scope, body: T.SaveBody) =>
    call<T.SaveResult>("PUT", `/${kind}/${encodeURIComponent(id)}${scopeQuery(scope)}`, body),
  registryToggle: (kind: T.RegistryKind, id: string, scope: T.Scope, enabled: boolean) =>
    call<T.SaveResult>("PATCH", `/${kind}/${encodeURIComponent(id)}${scopeQuery(scope)}`, { enabled }),
  registryDelete: (kind: T.RegistryKind, id: string, scope: T.Scope) =>
    call<T.DeleteResult>("DELETE", `/${kind}/${encodeURIComponent(id)}${scopeQuery(scope)}`),
  registryTest: <R>(kind: T.RegistryKind, id: string, repo: string | null, body: unknown = {}) =>
    call<R>("POST", `/${kind}/${encodeURIComponent(id)}/test${repoQuery(repo)}`, body),
  runPipeline: (id: string, repo: string, prompt: string, planMode?: string) =>
    call<{ id: string }>("POST", `/pipelines/${encodeURIComponent(id)}/run`, { repo, prompt, planMode }),
  schedules: () => call<T.ScheduleView[]>("GET", "/schedules"),
  configSchema: () => call<unknown>("GET", "/config/schema"),
  config: (scope: T.Scope) => call<T.ConfigView>("GET", `/config${scopeQuery(scope)}`),
  saveConfig: (scope: T.Scope, value: unknown) => call<T.ConfigSaveResult>("PUT", `/config${scopeQuery(scope)}`, { value }),
  keys: () => call<T.KeyView[]>("GET", "/keys"),
  setKey: (name: string, value: string) =>
    call<{ ok: boolean; name: string; created: boolean }>("PUT", `/keys/${encodeURIComponent(name)}`, { value }),
  deleteKey: (name: string) => call<{ ok: boolean }>("DELETE", `/keys/${encodeURIComponent(name)}`),
  logs: (level: string, tail: number) => call<T.LogsView>("GET", `/logs?level=${level}&tail=${tail}`),
  analytics: (groupBy: T.GroupBy, days: number, repo: string | null) => {
    const params = new URLSearchParams({ groupBy, from: String(Date.now() - days * 86400000), to: String(Date.now()) });
    if (repo !== null) params.set("repo", repo);
    return call<T.AnalyticsView>("GET", `/analytics?${params.toString()}`);
  },
  sessions: (q: string, repo: string | null) => {
    const params = new URLSearchParams({ limit: "300" });
    if (q.trim() !== "") params.set("q", q.trim());
    if (repo !== null) params.set("repo", repo);
    return call<T.SessionView[]>("GET", `/sessions?${params.toString()}`);
  },
  plugins: () => call<T.PluginStatus[]>("GET", "/plugins"),
  setPlugin: (name: string, enabled: boolean) =>
    call<T.PluginStatus>("POST", `/plugins/${encodeURIComponent(name)}/${enabled ? "enable" : "disable"}`),
};
