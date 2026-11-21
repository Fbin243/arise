export interface ModuleView {
  id: string;
  status: string;
  enabled: boolean;
  description: string;
  problems: string[];
  missingEnv: string[];
  running: boolean;
  steps: string[];
  probes: string[];
  events: string[];
}

export interface ScriptTestBody {
  run: string;
  kind: string;
  input: Record<string, unknown>;
  args: string[];
  env?: Record<string, string>;
  repo?: string;
}

export interface ScriptTestResult {
  ok: boolean;
  result:
    | { kind: "silent" }
    | { kind: "text"; text: string }
    | { kind: "json"; value: Record<string, unknown> }
    | { kind: "failed"; detail: string };
}

export interface CronView {
  key: string;
  id: string;
  repoName: string | null;
  schedule: string | null;
  enabled: boolean;
  temp: { questId: string; stepId: string } | null;
  nextRunAt: number | null;
  running: boolean;
  lastRun: CronRunView | null;
  action: { kind: string };
}

export interface CronRunView {
  id: string;
  trigger: string;
  status: string;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface WatchRunView {
  id: string;
  status: string;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface WatchView {
  id: string;
  short: string;
  watcherId: string;
  params: Record<string, string>;
  origin: string;
  questId: string | null;
  sessionId: string | null;
  everyMs: number;
  expiresAt: number | null;
  status: string;
  stopReason: string | null;
  lastError: string | null;
  runs: number;
  nextRunAt: number | null;
  lastRun: WatchRunView | null;
}

export interface WatcherDefView {
  id: string;
  source: string;
  enabled: boolean;
  problems: string[];
  value: {
    description: string;
    every: string;
    ttlMin: number;
    deliver: string[];
    params: { name: string; description: string; required: boolean; default?: string }[];
    background: { params: Record<string, string>; every?: string }[];
  };
}

export interface WatchAddBody {
  watcher: string;
  params: Record<string, string>;
  ttlMin?: number;
  every?: string;
  quest?: string;
  session?: string;
  deliver?: string[];
  origin?: string;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  baseUrl?: string;
  fetchImpl?: FetchFn;
}

export interface ConfigProblem {
  file: string;
  line: number;
  col: number;
  path: string;
  message: string;
}

export interface ValidateReport {
  ok: boolean;
  files: number;
  problems: ConfigProblem[];
  deprecations: string[];
}

export interface InitResult {
  dir: string;
  created: string[];
  schemas: number;
}

export interface MigrateResult {
  paths: string[];
  written: boolean;
  version: 1 | 2;
  unsupported: string[];
}

export class AriseClient {
  migrateConfig(options: { repo?: string; scope?: string; write: boolean }): Promise<MigrateResult> {
    return this.call("POST", "/migrate-config", options);
  }

  validateConfig(options: { path?: string; repo?: string; scope?: string } = {}): Promise<ValidateReport> {
    return this.call("POST", "/registry/validate", options);
  }

  initConfig(options: { path?: string; repo?: string; scope?: string } = {}): Promise<InitResult> {
    return this.call("POST", "/registry/init", options);
  }

  registrySchema(concept: string): Promise<unknown> {
    return this.call("GET", `/registry/schemas/${encodeURIComponent(concept)}`);
  }
  private readonly base: string;
  private readonly f: FetchFn;

  constructor(o: ClientOptions = {}) {
    this.base = o.baseUrl ?? `http://127.0.0.1:${process.env["ARISE_PORT"] ?? 7777}`;
    this.f = o.fetchImpl ?? fetch;
  }

  private async send(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
    const res = await this.f(`${this.base}/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data: unknown = text === "" ? {} : JSON.parse(text);
    return { status: res.status, data };
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { status, data } = await this.send(method, path, body);
    if (status < 200 || status > 299) throw new Error((data as { error?: string }).error ?? `HTTP ${status}`);
    return data as T;
  }

  worktrees(id: string) {
    return this.call<WorktreeView[]>("GET", `/quests/${id}/worktrees`);
  }
  async switchWorktree(id: string, target: string, confirm: boolean): Promise<WorktreeSwitchResult> {
    const { status, data } = await this.send("POST", `/quests/${id}/worktree`, { target, confirm });
    if (status === 409) return { needsConfirm: true, reasons: (data as { reasons: string[] }).reasons };
    if (status < 200 || status > 299) throw new Error((data as { error?: string }).error ?? `HTTP ${status}`);
    const ok = data as { worktree: string; branch: string };
    return { needsConfirm: false, worktree: ok.worktree, branch: ok.branch };
  }

  integrations() {
    return this.call<{ items: ModuleView[] }>("GET", "/integrations");
  }
  setIntegration(id: string, enabled: boolean) {
    return this.call<{ integration: ModuleView | null }>("PATCH", `/integrations/${id}`, { enabled });
  }
  testScript(body: ScriptTestBody) {
    return this.call<ScriptTestResult>("POST", "/scripts/test", body);
  }
  cronJobs() {
    return this.call<{ items: CronView[] }>("GET", "/cron");
  }
  runCron(ref: string) {
    return this.call<{ runId: string; run: CronRunView | null }>("POST", `/cron/${encodeURIComponent(ref)}/run`);
  }
  setCronEnabled(id: string, enabled: boolean) {
    return this.call("PATCH", `/cron/${encodeURIComponent(id)}`, { enabled });
  }
  cronRuns(ref: string, limit = 20) {
    return this.call<{ key: string; runs: CronRunView[] }>("GET", `/cron/${encodeURIComponent(ref)}/runs?limit=${String(limit)}`);
  }
  watcherDefs() {
    return this.call<{ items: WatcherDefView[] }>("GET", "/watchers");
  }
  watches(status?: string) {
    return this.call<{ items: WatchView[] }>("GET", status === undefined ? "/watches" : `/watches?status=${status}`);
  }
  addWatch(body: WatchAddBody) {
    return this.call<{ created: boolean; watch: WatchView }>("POST", "/watches", body);
  }
  removeWatch(id: string) {
    return this.call("DELETE", `/watches/${encodeURIComponent(id)}`);
  }
  resetWatch(id: string) {
    return this.call("POST", `/watches/${encodeURIComponent(id)}/reset`);
  }
  runWatch(id: string) {
    return this.call<{ runId: string; run: WatchRunView | null }>("POST", `/watches/${encodeURIComponent(id)}/run`);
  }
  watchRuns(id: string, limit = 20) {
    return this.call<{ id: string; runs: WatchRunView[] }>("GET", `/watches/${encodeURIComponent(id)}/runs?limit=${String(limit)}`);
  }
  models() {
    return this.call<ModelsView>("GET", "/models");
  }
  providers() {
    return this.call<ProviderView[]>("GET", "/providers");
  }
  connectKey(provider: string, key: string) {
    return this.call("POST", `/providers/${provider}/key`, { key });
  }
  startOauth(provider: string, methodId: string) {
    return this.call<OauthView>("POST", `/providers/${provider}/oauth`, { methodId });
  }
  oauthStatus(provider: string, attempt: string) {
    return this.call<{ status: string; message?: string }>("GET", `/providers/${provider}/oauth/${attempt}`);
  }
  completeOauth(provider: string, attempt: string, code?: string) {
    return this.call("POST", `/providers/${provider}/oauth/${attempt}/complete`, code === undefined ? {} : { code });
  }
  health() {
    return this.call<{ ok: boolean; stop: boolean }>("GET", "/health");
  }
  repos() {
    return this.call<{ id: string; path: string; name: string }[]>("GET", "/repos");
  }
  addRepo(path: string) {
    return this.call<{ id: string; name: string }>("POST", "/repos", { path });
  }
  quests() {
    return this.call<QuestView[]>("GET", "/quests");
  }
  quest(id: string) {
    return this.call<QuestView & { events: { kind: string; detail: string; ts: number }[]; steps: StepView[] }>("GET", `/quests/${id}`);
  }
  start(
    repo: string | undefined,
    prompt: string,
    opts: { pipeline?: string; facts?: Record<string, unknown>; labels?: Record<string, string> } = {},
  ) {
    return this.call<{ id: string }>("POST", "/quests", {
      ...(repo === undefined ? {} : { repo }),
      prompt,
      ...(opts.pipeline === undefined ? {} : { pipeline: opts.pipeline }),
      ...(opts.facts === undefined ? {} : { facts: opts.facts }),
      ...(opts.labels === undefined ? {} : { labels: opts.labels }),
    });
  }
  activity(id: string) {
    return this.call<{ agent: string; kind: string; text: string; ts: number }[]>("GET", `/quests/${id}/activity`);
  }
  answer(id: string, text: string) {
    return this.call("POST", `/quests/${id}/answer`, { text });
  }
  feedback(id: string, text: string) {
    return this.call("POST", `/quests/${id}/feedback`, { text });
  }
  approve(id: string) {
    return this.call("POST", `/quests/${id}/approve`);
  }
  reject(id: string) {
    return this.call("POST", `/quests/${id}/reject`);
  }
  stopQuest(id: string) {
    return this.call("POST", `/quests/${id}/stop`);
  }
  retry(id: string, fromStart = false) {
    return this.call("POST", `/quests/${id}/retry`, fromStart ? { fromStart: true } : {});
  }
  retryStep(id: string, step: string) {
    return this.call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/retry`);
  }
  skipStep(id: string, step: string, reason: string) {
    return this.call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/skip`, { reason });
  }
  gotoStep(id: string, step: string, text?: string) {
    return this.call("POST", `/quests/${id}/steps/${encodeURIComponent(step)}/goto`, text === undefined ? {} : { text });
  }
  editFacts(id: string, facts: Record<string, unknown>, replace: boolean) {
    return this.call<{ changed: string[] }>("PUT", `/quests/${id}/facts`, { facts, replace });
  }
  interrupt(id: string, reason?: string) {
    return this.call<{ interrupted: boolean }>("POST", `/quests/${id}/interrupt`, reason === undefined ? {} : { reason });
  }
  pause(id: string, reason?: string) {
    return this.call("POST", `/quests/${id}/pause`, reason === undefined ? {} : { reason });
  }
  unpause(id: string) {
    return this.call("POST", `/quests/${id}/unpause`, {});
  }
  doctor() {
    return this.call<DoctorReport>("GET", "/health/doctor");
  }
  steer(id: string, text: string) {
    return this.call("POST", `/quests/${id}/steer`, { text });
  }
  stopAll() {
    return this.call("POST", "/stop");
  }
  resume() {
    return this.call("POST", "/resume");
  }
}

export interface StepView {
  id: string;
  kind: string | null;
  status: string;
  attempts: number;
  detail: string | null;
  retries: number;
  resumes: number;
}

export interface DoctorReport {
  status: "ok" | "warn" | "fail";
  at: number;
  checks: { id: string; label: string; status: "ok" | "warn" | "fail"; detail: string }[];
}

export function formatDoctor(r: DoctorReport): string[] {
  const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" };
  const lines = r.checks.map((c) => `${mark[c.status]}  ${c.label.padEnd(24)} ${c.detail}`);
  return [...lines, "", `overall: ${r.status}`];
}

export function formatStep(s: StepView): string {
  const extra = [s.retries > 0 ? `retries ${String(s.retries)}` : "", s.resumes > 0 ? `resumes ${String(s.resumes)}` : ""]
    .filter((x) => x !== "")
    .join(" ");
  const detail = s.detail === null || s.detail === "" ? "" : `  ${s.detail.replace(/\s+/g, " ").slice(0, 80)}`;
  return `  ${s.id.padEnd(16)} ${s.status.padEnd(8)} x${String(s.attempts)} ${extra}${detail}`;
}

export interface WorktreeView {
  dir: string;
  branch: string | null;
  head: string;
  current: boolean;
  usedBy: string | null;
}

export type WorktreeSwitchResult = { needsConfirm: true; reasons: string[] } | { needsConfirm: false; worktree: string; branch: string };

export function formatWorktree(w: WorktreeView): string {
  const mark = w.current ? "*" : " ";
  const used = w.usedBy === null ? "" : `  (used by ${w.usedBy.slice(0, 8)})`;
  return `${mark} ${w.branch ?? "detached"}  ${w.dir}${used}`;
}

export interface QuestView {
  id: string;
  repoId?: string | null;
  title: string;
  branch: string | null;
  worktree?: string | null;
  stage: string;
  status: string;
  lane: string;
  costUsd: number;
  needsHumanReason: string | null;
  pause?: { reason: string; step: string; detail: string; until: number | null } | null;
  facts: Record<string, unknown>;
}

export const LANE_LABEL: Record<string, string> = {
  needs_you: "Penalty zone",
  working: "Hunting",
  waiting: "Waiting",
  ready: "Ready",
  cleared: "Quest cleared",
};

export function formatQuestLine(q: QuestView): string {
  const pr = typeof q.facts["pr.number"] === "number" ? ` PR#${String(q.facts["pr.number"])}` : "";
  const why = q.needsHumanReason ? ` (${q.needsHumanReason})` : "";
  const bare = q.repoId === null ? " [no repo]" : "";
  return `${q.id.slice(0, 8)}  ${(LANE_LABEL[q.lane] ?? q.lane).padEnd(15)} ${q.status.padEnd(18)} $${q.costUsd.toFixed(2)}${pr}  ${q.title}${bare}${why}`;
}

export function formatIntegration(e: ModuleView): string {
  const state = e.running ? "running" : e.status;
  const issues = e.problems.length > 0 ? `  ${e.problems.join("; ")}` : "";
  return `${e.id.padEnd(12)} ${state}${issues}`;
}

export function formatCron(j: CronView): string {
  const enabled = j.enabled ? "on" : "off";
  const on = j.temp !== null ? "temp" : enabled;
  const next = j.nextRunAt === null ? "-" : new Date(j.nextRunAt).toISOString();
  const last = j.lastRun === null ? "-" : `${j.lastRun.status}`;
  return `${j.key.padEnd(24)} ${on.padEnd(4)} ${(j.schedule ?? "manual").padEnd(18)} next ${next}  last ${last}  ${j.action.kind}`;
}

export function formatCronRun(r: CronRunView): string {
  const when = new Date(r.startedAt).toISOString();
  return `${when}  ${r.trigger.padEnd(9)} ${r.status.padEnd(8)} ${r.detail.replace(/\s+/g, " ").slice(0, 80)}`;
}

export interface ModelsView {
  available: { ref: string; provider: string; name: string }[];
}

export interface ProviderView {
  id: string;
  name: string;
  connected: boolean;
  methods: { id: string; kind: string; label: string }[];
}

export interface OauthView {
  attemptId: string;
  url: string;
  instructions: string;
  needsCode: boolean;
}
