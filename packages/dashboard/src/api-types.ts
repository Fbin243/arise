import type { Json } from "./json";

export type RegistryKind = "bots" | "skills" | "tools" | "mcps" | "pipelines" | "cron" | "webhooks" | "notifiers";
export type Source = "builtin" | "user" | "project";
export type ScopeName = "user" | "project";

export interface Scope {
  scope: ScopeName;
  repo: string | null;
}

export interface EntryView {
  id: string;
  source: Source;
  enabled: boolean;
  path: string;
  value: Json;
  problems: string[];
  warnings: string[];
}

export interface EntryDetail extends EntryView {
  files: Record<string, string>;
  doc?: Json | null;
}

export interface RegistryListView {
  items: EntryView[];
  problems: string[];
  warnings: string[];
}

export interface SaveResult {
  ok: boolean;
  id: string;
  scope: ScopeName;
  paths: string[];
  reloadProblems: string[];
  entry: EntryView;
}

export interface DeleteResult {
  ok: boolean;
  deleted: string[];
  reloadProblems: string[];
}

export interface SaveBody {
  value?: Json;
  raw?: string;
  system?: string;
}

export interface BotTest {
  ok: boolean;
  bot?: string;
  model?: string;
  access?: string;
  skills?: string[];
  tools?: string[];
  mcps?: string[];
  system?: string;
  rendered?: string;
  error?: string;
  problems: string[];
}

export interface SkillTest {
  ok: boolean;
  id: string;
  name: string;
  description: string;
  bodyChars: number;
  problems: string[];
}

export interface ToolTest {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  argv: string[];
  problems: string[];
}

export interface McpTest {
  ok: boolean;
  tools: { name: string; description: string }[];
  error?: string;
  problems: string[];
}

export interface PipelineTest {
  ok: boolean;
  problems: string[];
  nodes: { id: string; kind: string; stage: string; bot: string | null; waits: string[] }[];
  edges: { from: string; to: string; kind: "needs" | "fail" | "changes" | "timeout" }[];
}

export interface CronTest {
  ok: boolean;
  problems: string[];
  nextRuns: number[];
}

export interface CronRun {
  id: string;
  trigger: string;
  status: string;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface CronView {
  key: string;
  id: string;
  repoId: string | null;
  repoName: string | null;
  source: string;
  schedule: string | null;
  timezone: string | null;
  enabled: boolean;
  concurrency: string;
  catchUp: boolean;
  deliver: string[];
  action: { kind: string; run?: string; bot?: string; model?: string; pipeline?: string };
  temp: { questId: string; stepId: string } | null;
  template: boolean;
  running: boolean;
  nextRunAt: number | null;
  upcoming: number[];
  lastRun: CronRun | null;
  problems: string[];
  warnings: string[];
}

export interface WatcherDefView {
  id: string;
  source: Source;
  enabled: boolean;
  problems: string[];
  value: Json;
}

export interface WatchRun {
  id: string;
  status: string;
  startedAt: number;
  finishedAt: number | null;
  detail: string;
  events: number;
}

export interface WatchInstanceView {
  id: string;
  short: string;
  watcherId: string;
  params: Record<string, string>;
  origin: string;
  questId: string | null;
  questTitle: string | null;
  sessionId: string | null;
  everyMs: number;
  expiresAt: number | null;
  status: string;
  stopReason: string | null;
  lastError: string | null;
  runs: number;
  failures: number;
  running: boolean;
  watcherKnown: boolean;
  nextRunAt: number | null;
  lastRun: WatchRun | null;
  health: WatchHealth;
  unhealthyAt: number | null;
}

export interface WatchAddInput {
  watcher: string;
  params: Record<string, string>;
  ttlMin?: number;
  every?: string;
  quest?: string;
  session?: string;
}

export interface DeliveryView {
  id: string;
  webhook_id: string;
  received_at: number;
  status: string;
  detail: string;
  events: number;
  actions: number;
}

export interface WebhookView {
  id: string;
  source: string;
  repo: string | null;
  enabled: boolean;
  description: string;
  route: string;
  url: string | null;
  secretEnv: string | null;
  secretSet: boolean;
  verify: string | null;
  signature: string | null;
  signatureHeader: string | null;
  parser: string | null;
  events: string[];
  transform: { run: string } | null;
  prompt: string | null;
  deliver: string[];
  deliverOnly: boolean;
  coalesce: { key: string; windowSec: number; maxWaitSec?: number } | null;
  rateLimitPerMin: number | null;
  actions: unknown[];
  lastDelivery: DeliveryView | null;
  problems: string[];
  warnings: string[];
}

export interface ModuleView {
  id: string;
  status: string;
  enabled: boolean;
  description: string;
  problems: string[];
  requiredEnv: string[];
  missingEnv: string[];
  steps: string[];
  probes: string[];
  events: string[];
  webhooks: string[];
  rawConfig: Record<string, unknown>;
  running: boolean;
  runtimeError: string | null;
}

export interface NotifierResult {
  at: number;
  ok: boolean;
  detail: string;
}

export interface NotifierTest {
  ok: boolean;
  problems: string[];
}

export interface ConfigView {
  scope: ScopeName;
  repo: string | null;
  path: string;
  exists: boolean;
  value: Json;
  effective: Json;
}

export interface ConfigSaveResult {
  ok: boolean;
  path: string;
  reloadProblems: string[];
  config: ConfigView;
}

export interface KeyView {
  name: string;
  redacted: string;
  length: number;
}

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

export interface LogEntry {
  ts: number;
  level: LogLevel;
  msg: string;
  fields: Json;
}

export interface LogsView {
  path: string;
  entries: LogEntry[];
}

export type GroupBy = "day" | "bot" | "model" | "pipeline" | "step";

export interface AnalyticsRow {
  key: string;
  usd: number;
  tokens: number;
  runs: number;
}

export interface AnalyticsView {
  from: number;
  to: number;
  groupBy: GroupBy;
  rows: AnalyticsRow[];
  total: { usd: number; tokens: number; runs: number };
}

export interface SessionView {
  sessionId: string;
  questId: string;
  questTitle: string;
  repoId: string;
  pipeline: string;
  step: string | null;
  bot: string | null;
  model: string | null;
  runs: number;
  usd: number;
  tokens: number;
  firstAt: number;
  lastAt: number;
}

export type StepStatus = "pending" | "running" | "success" | "fail" | "changes" | "wait" | "halted" | "timeout";

export interface QuestStep {
  id: string;
  kind: string | null;
  stage: string;
  bot: string | null;
  needs: string[];
  on: { fail?: string; changes?: string; timeout?: string };
  status: StepStatus;
  attempts: number;
  detail: string | null;
  updatedAt: number | null;
  enteredAt: number | null;
  loops: { fail: number; changes: number; timeout: number };
  retries: number;
  resumes: number;
  timeoutMin: number | null;
  maxWaitMin: number | null;
}

export interface QuestPause {
  reason: "retry" | "quota" | "manual";
  step: string;
  detail: string;
  until: number | null;
  at: number;
}

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorReport {
  status: CheckStatus;
  at: number;
  checks: { id: string; label: string; status: CheckStatus; detail: string }[];
}

export interface WatchHealth {
  state: "ok" | "idle" | "stale" | "failing" | "failed";
  unhealthy: boolean;
  lastOkAt: number | null;
  detail: string;
}
