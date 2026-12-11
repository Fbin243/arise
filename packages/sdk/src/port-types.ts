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
  permissions: { workspace: "read" | "write"; shell?: string[] };
  skills: BoundSkill[];
  tools: BoundTool[];
  mcps: BoundMcp[];
}

export interface AgentFile {
  name: string;
  mime: string;
  path: string;
}

export interface AgentRunArgs {
  questId: string;
  directory: string;
  agent: string;
  model: string;
  prompt: string;
  files?: AgentFile[];
  sessionId?: string;
  step?: string;
  binding: AgentBinding;
  onSession?: (sessionId: string) => void;
  fallback?: boolean;
  outputSchema?: Record<string, unknown>;
  runtimeOptions?: Record<string, unknown>;
}

export interface AgentRunResult {
  sessionId: string;
  text: string;
  costUsd: number;
  tokens: number;
  needsInput?: boolean;
  model?: string;
  output?: Record<string, unknown>;
}

export interface ActivityLine {
  questId: string;
  agent: string;
  kind: "tool" | "text" | "reasoning" | "result" | "step" | "error";
  text: string;
  ts: number;
}

export interface RuntimePort {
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

export interface RuntimeForm {
  id: string;
  sessionID: string;
  title: string;
  fields: {
    key: string;
    title: string;
    description?: string | undefined;
    type: string;
    custom?: boolean | undefined;
    minItems?: number | undefined;
    maxItems?: number | undefined;
    options?: { value: string; label: string; description?: string | undefined }[] | undefined;
  }[];
}

export interface RuntimeFormsPort {
  list(questId: string, sessionId: string): Promise<RuntimeForm[]>;
  reply(input: { questId: string; sessionId: string; formId: string; answer: Record<string, unknown> }): Promise<void>;
}

export interface ShellCommand {
  name: string;
  run: string;
  serial: boolean;
}

export interface ShellCommandResult {
  name: string;
  ok: boolean;
  output?: string;
  durationMs?: number;
}

export interface ShellResult {
  ok: boolean;
  summary: string;
  results: ShellCommandResult[];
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
  shell: ShellPort;
}

export interface SecretsPort {
  get(name: string): string | undefined;
}

export interface ChangeNotice {
  seq: number;
  entity: string;
  entity_id: string;
  op: string;
  ts: number;
  questId: string | null;
}
