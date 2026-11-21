import { asRecord, asString, asStrings } from "./json";
import type * as T from "./api-types";

export interface PlanView {
  state: string;
  text: string | null;
  pendingQuestions: string | null;
  questions: PlanQuestion[];
  questionRounds: number;
  revisionRounds: number;
}

export interface Quest {
  id: string;
  repoId: string | null;
  title: string;
  branch: string | null;
  slug: string | null;
  stage: string;
  activity: string;
  status: string;
  lane: Lane;
  needsHumanReason: string | null;
  pause?: T.QuestPause | null;
  progress?: { id: string; status: T.StepStatus }[];
  fixLoops: number;
  costUsd: number;
  facts: Record<string, unknown>;
  labels?: Record<string, string>;
  plan: PlanView | null;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
}

export type Lane = "needs_you" | "working" | "waiting" | "ready" | "cleared";

export function prOf(q: Pick<Quest, "facts">): { number: number; url: string } | null {
  const number = q.facts["pr.number"];
  const url = q.facts["pr.url"];
  return typeof number === "number" && typeof url === "string" ? { number, url } : null;
}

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
  sessions: string[];
  events: { id: string; kind: string; detail: string; ts: number }[];
  costs: { agent: string; usd: number; tokens: number; runs: number }[];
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
  let data: unknown = null;
  try {
    data = await res.json();
  } catch (error) {
    void error;
  }
  if (!res.ok) throw errorFrom(res.status, data);
  return data as T;
}

export interface ModelsView {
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
  providers: () => call<Provider[]>("GET", "/providers"),
  connectKey: (id: string, key: string) => call("POST", `/providers/${id}/key`, { key }),
  startOauth: (id: string, methodId: string) => call<OauthAttempt>("POST", `/providers/${id}/oauth`, { methodId }),
  oauthStatus: (id: string, attempt: string) => call<{ status: string; message?: string }>("GET", `/providers/${id}/oauth/${attempt}`),
  completeOauth: (id: string, attempt: string, code: string) => call("POST", `/providers/${id}/oauth/${attempt}/complete`, { code }),
  quests: () => call<Quest[]>("GET", "/quests"),
  quest: (id: string) => call<QuestDetail>("GET", `/quests/${id}`),
  repos: () => call<Repo[]>("GET", "/repos"),
  health: () => call<{ ok: boolean; stop: boolean }>("GET", "/health"),
  start: (
    repo: string | undefined,
    prompt: string,
    opts: { pipeline?: string; facts?: Record<string, unknown>; labels?: Record<string, string> } = {},
  ) => call<{ id: string }>("POST", "/quests", { ...(repo === undefined ? {} : { repo }), prompt, ...opts }),
  answer: (id: string, text: string) => call("POST", `/quests/${id}/answer`, { text }),
  feedback: (id: string, text: string) => call("POST", `/quests/${id}/feedback`, { text }),
  act: (id: string, action: "approve" | "reject" | "stop" | "retry") => call("POST", `/quests/${id}/${action}`),
  resumeQuest: (id: string, text: string) => call("POST", `/quests/${id}/resume`, { text }),
  restartQuest: (id: string) => call("POST", `/quests/${id}/retry`, { fromStart: true }),
  pause: (id: string) => call("POST", `/quests/${id}/pause`, {}),
  unpause: (id: string) => call("POST", `/quests/${id}/unpause`, {}),
  interrupt: (id: string) => call<{ interrupted: boolean }>("POST", `/quests/${id}/interrupt`, {}),
  retryStep: (id: string, step: string) => call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/retry`, {}),
  skipStep: (id: string, step: string, reason: string) => call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/skip`, { reason }),
  gotoStep: (id: string, step: string, text: string) => call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/goto`, { text }),
  editFacts: (id: string, facts: Record<string, unknown>) =>
    call<{ changed: string[] }>("PUT", `/quests/${id}/facts`, { facts, replace: true }),
  doctor: () => call<T.DoctorReport>("GET", "/health/doctor"),
  steer: (id: string, text: string) => call("POST", `/quests/${id}/steer`, { text }),
  stopAll: () => call("POST", "/stop"),
  restartServer: () => call("POST", "/restart"),
  resume: () => call("POST", "/resume"),
  registryList: (kind: T.RegistryKind, repo: string | null) =>
    call<T.RegistryListView>("GET", `/${kind}${repoQuery(repo)}${repo === null ? "?" : "&"}entries=1`),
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
  runPipeline: (id: string, repo: string, prompt: string, facts?: Record<string, unknown>) =>
    call<{ id: string }>("POST", `/pipelines/${encodeURIComponent(id)}/run`, { repo, prompt, facts }),
  cron: () => call<{ items: T.CronView[] }>("GET", "/cron"),
  runCron: (key: string) => call<{ ok: boolean; runId: string; run: T.CronRun | null }>("POST", `/cron/${encodeURIComponent(key)}/run`),
  cronRuns: (key: string) => call<{ key: string; runs: T.CronRun[] }>("GET", `/cron/${encodeURIComponent(key)}/runs?limit=20`),
  watcherDefs: () => call<{ items: T.WatcherDefView[] }>("GET", "/watchers"),
  watches: () => call<{ items: T.WatchInstanceView[] }>("GET", "/watches"),
  addWatch: (body: T.WatchAddInput) =>
    call<{ created: boolean; watch: T.WatchInstanceView }>("POST", "/watches", { ...body, origin: "user" }),
  removeWatch: (id: string) => call<{ ok: boolean }>("DELETE", `/watches/${encodeURIComponent(id)}`),
  runWatch: (id: string) => call<{ ok: boolean; runId: string; run: T.WatchRun | null }>("POST", `/watches/${encodeURIComponent(id)}/run`),
  resetWatch: (id: string) => call<{ ok: boolean }>("POST", `/watches/${encodeURIComponent(id)}/reset`, {}),
  resumeWatch: (id: string) => call<{ ok: boolean }>("POST", `/watches/${encodeURIComponent(id)}/resume`, {}),
  watchRuns: (id: string) => call<{ id: string; runs: T.WatchRun[] }>("GET", `/watches/${encodeURIComponent(id)}/runs?limit=20`),
  webhooks: () => call<{ items: T.WebhookView[] }>("GET", "/webhooks"),
  deliveries: (id: string) => call<{ deliveries: T.DeliveryView[] }>("GET", `/webhooks/${encodeURIComponent(id)}/deliveries?limit=20`),
  testWebhook: (id: string, payload: unknown) =>
    call<{ ok: boolean; outcome: string; body: string; events: number; actions: number }>(
      "POST",
      `/webhooks/${encodeURIComponent(id)}/test`,
      { payload },
    ),
  notifierResults: () => call<Record<string, T.NotifierResult>>("GET", "/notifier-results"),
  integrations: (repo: string | null) => call<{ items: T.ModuleView[] }>("GET", `/integrations${repoQuery(repo)}`),
  setIntegrationEnabled: (id: string, scope: T.Scope, enabled: boolean) =>
    call<{ ok: boolean; reloadProblems: string[] }>("PATCH", `/integrations/${encodeURIComponent(id)}${scopeQuery(scope)}`, { enabled }),
  saveIntegrationConfig: (id: string, scope: T.Scope, value: unknown) =>
    call<{ ok: boolean; reloadProblems: string[] }>("PUT", `/integrations/${encodeURIComponent(id)}/config${scopeQuery(scope)}`, { value }),
  configSchema: () => call<unknown>("GET", "/config/schema"),
  registrySchemas: () => call<Record<string, unknown>>("GET", "/registry/schemas"),
  registrySchema: (concept: string) => call<unknown>("GET", `/registry/schemas/${encodeURIComponent(concept)}`),
  validateRegistry: (body: { path?: string; scope?: string; repo?: string }) =>
    call<{
      ok: boolean;
      files: number;
      problems: { file: string; line: number; col: number; path: string; message: string }[];
      deprecations: string[];
    }>("POST", "/registry/validate", body),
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
};
