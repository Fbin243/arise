import type { ChangedFile, NotifyEvent, Ports, PrSnapshot, TranscriptPort, TranscriptSession, WorktreeEntry } from "./ports.js";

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
  reviewVerdict?: string;
  verifyResults?: boolean[];
  files?: ChangedFile[];
  rebaseConflict?: boolean;
  plannerReplies?: string[];
  commitCounts?: number[];
  needsInputAgents?: string[];
  throwOnAgent?: string;
}

export function makeFakePorts(opts: FakeOptions = {}) {
  const calls: string[] = [];
  const prompts: { agent: string; prompt: string }[] = [];
  const notes: NotifyEvent[] = [];
  const commitQueue = [...(opts.commitCounts ?? [])];
  const needsInput = new Set(opts.needsInputAgents ?? []);
  const worktrees: WorktreeEntry[] = [...(opts.worktrees ?? [])];
  const dirty = new Set<string>(opts.dirty ?? []);
  const plannerQueue = [...(opts.plannerReplies ?? [])];
  const verifyQueue = [...(opts.verifyResults ?? [true])];
  const pr: PrSnapshot = {
    number: 1,
    url: "https://example.test/pr/1",
    draft: false,
    ciState: "pending",
    changesRequested: false,
    conflict: false,
    approved: true,
    reviewPending: false,
    headSha: "sha1",
    merged: false,
    files: opts.files ?? [{ path: "src/a.ts", additions: 5, deletions: 1 }],
  };
  function scripted(agent: string): string {
    if (agent === "reviewer") return opts.reviewVerdict ?? "VERDICT: APPROVE";
    if (agent === "planner") return plannerQueue.shift() ?? "PLAN: planner done";
    return `${agent} done`;
  }
  const ports: Ports = {
    runtime: {
      async runAgent(a) {
        calls.push(`agent:${a.agent}`);
        prompts.push({ agent: a.agent, prompt: a.prompt });
        if (opts.throwOnAgent === a.agent) throw new Error(`${a.agent} crashed`);
        const text = scripted(a.agent);
        return { sessionId: `s-${a.questId}`, text, costUsd: 0.1, tokens: 100, needsInput: needsInput.has(a.agent) };
      },
      async abort() {},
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
        return pr.files;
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
        return pr.headSha;
      },
      async commitsAhead() {
        return commitQueue.shift() ?? 1;
      },
      async remove() {
        return { removed: true };
      },
    },
    vcs: {
      async openPr() {
        calls.push("vcs:openPr");
        return { number: pr.number, url: pr.url };
      },
      async getPr() {
        return { ...pr };
      },
      async merge() {
        calls.push("vcs:merge");
        pr.merged = true;
      },
      async comment() {},
      async setCheck() {
        calls.push("vcs:check");
      },
      async openRevertPr() {
        calls.push("vcs:revert");
        return { number: 2, url: "https://example.test/pr/2" };
      },
    },
    verify: {
      async run() {
        const ok = verifyQueue.shift() ?? true;
        calls.push(`verify:${ok}`);
        return { ok, summary: ok ? "all green" : "tests failed", results: [] };
      },
    },
    notifier: {
      async notify(e) {
        notes.push(e);
      },
    },
  };
  return { ports, calls, prompts, notes, pr, needsInput, worktrees, dirty };
}
