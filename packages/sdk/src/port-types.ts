export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface BoundSkill {
  id: string;
  description: string;
  body: string;
  path: string;
}

export interface BoundTool {
  id: string;
  description: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface BoundMcp {
  id: string;
  description: string;
  command?: string;
  args: string[];
  url?: string;
  env: Record<string, string>;
  headers: Record<string, string>;
}

export interface AgentBinding {
  system: string;
  permissions: { workspace: "read" | "write" };
  skills: BoundSkill[];
  tools: BoundTool[];
  mcps: BoundMcp[];
}

export interface AgentRunArgs {
  questId: string;
  directory: string;
  agent: string;
  model: string;
  prompt: string;
  sessionId?: string;
  step?: string;
  binding: AgentBinding;
  onSession?: (sessionId: string) => void;
  fallback?: boolean;
}

export interface AgentRunResult {
  sessionId: string;
  text: string;
  costUsd: number;
  tokens: number;
  needsInput?: boolean;
  model?: string;
}

export interface ActivityLine {
  questId: string;
  agent: string;
  kind: "tool" | "text" | "reasoning" | "result" | "step" | "error";
  text: string;
  ts: number;
}

export interface RuntimePort {
  runAgent(args: AgentRunArgs): Promise<AgentRunResult>;
  abort(sessionId: string): Promise<void>;
  send?(sessionId: string, text: string): Promise<void>;
  activityAt?(sessionId: string): number | undefined;
  ping?(): Promise<void>;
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

export interface TranscriptPort {
  transcript(questId: string, knownSessionIds: string[]): Promise<TranscriptSession[]>;
}

export interface WorktreeEntry {
  dir: string;
  branch: string | null;
  head: string;
}

export interface WorkspacePort {
  create(repoPath: string, branch: string, base: string): Promise<string>;
  list(repoPath: string): Promise<WorktreeEntry[]>;
  isDirty(dir: string): Promise<boolean>;
  commitAll(dir: string, message: string): Promise<boolean>;
  diffStat(dir: string, base: string): Promise<ChangedFile[]>;
  diffText(dir: string, base: string): Promise<string>;
  rebase(dir: string, base: string): Promise<{ ok: boolean; conflict: boolean }>;
  push(dir: string, branch: string): Promise<void>;
  headSha(dir: string): Promise<string>;
  commitsAhead(dir: string, base: string): Promise<number>;
  remove(dir: string): Promise<{ removed: boolean; reason?: string }>;
}

export interface ShellCommand {
  name: string;
  run: string;
  serial: boolean;
}

export interface ShellResult {
  ok: boolean;
  summary: string;
  results: { name: string; ok: boolean }[];
}

export interface ShellPort {
  run(dir: string, commands: ShellCommand[]): Promise<ShellResult>;
}

export type NotifyKind = string;

export interface NotifyEvent {
  deliver?: string[];
  questId: string;
  kind: NotifyKind;
  title?: string;
  text: string;
  actions?: string[];
}

export interface NotifierPort {
  notify(e: NotifyEvent): Promise<void>;
}

export interface ScriptRunArgs {
  path: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  input: string;
  timeoutSec: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
}

export interface ScriptRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

export interface ScriptPort {
  run(args: ScriptRunArgs): Promise<ScriptRunResult>;
}

export interface Ports {
  script: ScriptPort;
  runtime: RuntimePort;
  workspace: WorkspacePort;
  shell: ShellPort;
  notifier: NotifierPort;
}
