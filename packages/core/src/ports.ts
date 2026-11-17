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
  access: "read-only" | "worktree-write";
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

export interface PrSnapshot {
  number: number;
  url: string;
  draft: boolean;
  ciState: "pending" | "success" | "failure" | "none";
  changesRequested: boolean;
  conflict: boolean;
  approved: boolean;
  reviewPending: boolean;
  headSha: string;
  merged: boolean;
  files: ChangedFile[];
}

export interface DeploymentState {
  environment: string;
  state: "pending" | "success" | "failure" | "inactive" | "none";
  description: string;
  url: string;
}

export interface VcsPort {
  openPr(a: { repoPath: string; branch: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>;
  getPr(repoPath: string, number: number): Promise<PrSnapshot>;
  merge(repoPath: string, number: number): Promise<void>;
  comment(repoPath: string, number: number, body: string): Promise<void>;
  setCheck(repoPath: string, sha: string, name: string, state: "success" | "failure" | "pending", summary: string): Promise<void>;
  openRevertPr(repoPath: string, number: number, reason: string): Promise<{ number: number; url: string }>;
  deployment?(repoPath: string, ref: string, environment: string | undefined): Promise<DeploymentState>;
}

export interface VerifyResult {
  ok: boolean;
  summary: string;
  results: { name: string; ok: boolean }[];
}

export interface VerifyPort {
  run(dir: string, commands: { name: string; run: string; serial: boolean }[]): Promise<VerifyResult>;
}

export interface NotifyEvent {
  questId: string;
  kind: "needs_human" | "pr_opened" | "cleared" | "failed" | "post_merge_failed" | "info" | "plan_questions" | "plan_ready";
  text: string;
  actions?: ("approve" | "reject" | "stop" | "accept" | "retry")[];
}

export interface NotifierPort {
  notify(e: NotifyEvent): Promise<void>;
}

export interface Ports {
  runtime: RuntimePort;
  workspace: WorkspacePort;
  vcs: VcsPort;
  verify: VerifyPort;
  notifier: NotifierPort;
}
