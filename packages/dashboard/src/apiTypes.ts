import type { Json } from "./json";

export type RegistryKind = "bots" | "skills" | "tools" | "mcps" | "watchers" | "pipelines" | "triggers";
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
}

export interface EntryDetail extends EntryView {
  files: Record<string, string>;
}

export interface RegistryListView {
  items: EntryView[];
  problems: string[];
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

export interface WatcherTest {
  ok: boolean;
  kind: string;
  description?: string;
  polled: boolean;
  note?: string;
  fired?: boolean;
  failed?: boolean;
  detail?: string;
  events?: { target: string; body: string; key: string }[];
  error?: string;
  problems: string[];
}

export interface PipelineTest {
  ok: boolean;
  problems: string[];
  nodes: { id: string; kind: string; stage: string; bot: string | null; watchers: string[] }[];
  edges: { from: string; to: string; kind: "needs" | "fail" | "changes" }[];
}

export interface TriggerTest {
  ok: boolean;
  problems: string[];
  nextRuns: number[];
}

export interface ScheduleView {
  key: string;
  repoId: string;
  repoName: string;
  triggerId: string;
  source: Source;
  pipeline: string;
  cron: string;
  timezone: string | null;
  prompt: string;
  enabled: boolean;
  nextRuns: number[];
  lastRun: number | null;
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

export interface PluginStatus {
  name: string;
  enabled: boolean;
  running: boolean;
  missingEnv: string[];
  error?: string;
}

export interface QuestStep {
  id: string;
  kind: string | null;
  stage: string;
  bot: string | null;
  needs: string[];
  status: "pending" | "running" | "success" | "fail" | "changes" | "wait" | "halted";
  attempts: number;
  detail: string | null;
  updatedAt: number;
}
