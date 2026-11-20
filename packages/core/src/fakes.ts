import type {
  ChangedFile,
  NotifyEvent,
  Ports,
  ScriptRunArgs,
  ScriptRunResult,
  TranscriptPort,
  TranscriptSession,
  WorktreeEntry,
} from "@arise/sdk/ports";

export function createFakeTranscript(sessions: TranscriptSession[] = []) {
  const calls: { questId: string; known: string[] }[] = [];
  const port: TranscriptPort = {
    async transcript(questId, known) {
      calls.push({ questId, known });
      return sessions;
    },
  };
  return { port, calls };
}

export interface FakeOptions {
  worktrees?: WorktreeEntry[];
  dirty?: string[];
  replies?: Record<string, string[]>;
  fallback?: Record<string, string>;
  shellResults?: boolean[];
  files?: ChangedFile[];
  rebaseConflict?: boolean;
  commitCounts?: number[];
  needsInputAgents?: string[];
  throwOnAgent?: string;
  script?: (a: ScriptRunArgs) => Partial<ScriptRunResult>;
}

export function makeFakePorts(opts: FakeOptions = {}) {
  const calls: string[] = [];
  const prompts: { agent: string; prompt: string }[] = [];
  const notes: NotifyEvent[] = [];
  const scriptCalls: ScriptRunArgs[] = [];
  const sent: { sessionId: string; text: string }[] = [];
  const commitQueue = [...(opts.commitCounts ?? [])];
  const needsInput = new Set(opts.needsInputAgents ?? []);
  const worktrees: WorktreeEntry[] = [...(opts.worktrees ?? [])];
  const dirty = new Set<string>(opts.dirty ?? []);
  const replies = new Map(Object.entries(opts.replies ?? {}).map(([k, v]) => [k, [...v]]));
  const shellQueue = [...(opts.shellResults ?? [true])];
  const files = opts.files ?? [{ path: "src/a.ts", additions: 5, deletions: 1 }];
  const headSha = "sha1";
  function scripted(agent: string): string {
    return replies.get(agent)?.shift() ?? opts.fallback?.[agent] ?? `${agent} done`;
  }
  const ports: Ports = {
    script: {
      async run(a) {
        scriptCalls.push(a);
        const r = opts.script?.(a) ?? {};
        return { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false, ...r };
      },
    },
    runtime: {
      async runAgent(a) {
        calls.push(`agent:${a.agent}`);
        prompts.push({ agent: a.agent, prompt: a.prompt });
        if (opts.throwOnAgent === a.agent) throw new Error(`${a.agent} crashed`);
        const text = scripted(a.agent);
        return { sessionId: `s-${a.questId}`, text, costUsd: 0.1, tokens: 100, needsInput: needsInput.has(a.agent) };
      },
      async abort() {},
      async send(sessionId, text) {
        sent.push({ sessionId, text });
      },
    },
    workspace: {
      async create() {
        calls.push("ws:create");
        return "/tmp/fake-worktree";
      },
      async list() {
        return worktrees.map((w) => ({ ...w }));
      },
      async isDirty(dir) {
        return dirty.has(dir);
      },
      async commitAll() {
        calls.push("ws:commit");
        return true;
      },
      async diffStat() {
        return files;
      },
      async diffText() {
        return "diff";
      },
      async rebase() {
        calls.push("ws:rebase");
        return opts.rebaseConflict ? { ok: false, conflict: true } : { ok: true, conflict: false };
      },
      async push() {
        calls.push("ws:push");
      },
      async headSha() {
        return headSha;
      },
      async commitsAhead() {
        return commitQueue.shift() ?? 1;
      },
      async remove() {
        return { removed: true };
      },
    },
    shell: {
      async run() {
        const ok = shellQueue.shift() ?? true;
        calls.push(`shell:${ok}`);
        return { ok, summary: ok ? "all green" : "tests failed", results: [] };
      },
    },
    notifier: {
      async notify(e) {
        notes.push(e);
      },
    },
  };
  return { ports, calls, prompts, notes, scriptCalls, sent, needsInput, worktrees, dirty };
}
