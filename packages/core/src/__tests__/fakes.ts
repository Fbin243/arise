import { mkdirSync, rmSync } from "node:fs";
import type { Channel } from "@arise/sdk/plugin";
import type {
  AgentRunArgs,
  AgentRunResult,
  AgentRuntime,
  NotifyEvent,
  ScriptRunArgs,
  ScriptRunResult,
  TranscriptPort,
  TranscriptSession,
} from "@arise/sdk/ports";
import { FULL_RUNTIME_CAPS } from "@arise/sdk/ports";
import { ChannelRegistry } from "../exec/channels.js";
import type { EnginePorts, RepoDir, RepoPort } from "../repo-port.js";
import { RuntimeRegistry } from "../runtime/registry.js";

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
  workdirs?: RepoDir[];
  dirty?: string[];
  replies?: Record<string, string[]>;
  fallback?: Record<string, string>;
  shellResults?: boolean[];
  publishConflict?: boolean;
  aheadCounts?: number[];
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
  const aheadQueue = [...(opts.aheadCounts ?? [])];
  const needsInput = new Set(opts.needsInputAgents ?? []);
  const workdirs: RepoDir[] = [...(opts.workdirs ?? [])];
  const dirty = new Set<string>(opts.dirty ?? []);
  const replies = new Map(Object.entries(opts.replies ?? {}).map(([k, v]) => [k, [...v]]));
  const shellQueue = [...(opts.shellResults ?? [true])];
  const scratch = { created: [] as string[], removed: [] as string[] };
  const channel: Channel = {
    id: "fake",
    async send(message) {
      notes.push(message);
    },
  };
  const channels = new ChannelRegistry();
  channels.register(channel, true);
  function scripted(id: string): string {
    return replies.get(id)?.shift() ?? opts.fallback?.[id] ?? `${id} done`;
  }
  const repo: RepoPort = {
    async open(input) {
      calls.push("ws:create");
      const name = input.slug === null ? input.questId.slice(0, 8) : `${input.slug}-${input.questId.slice(0, 8)}`;
      return { dir: "/tmp/fake-worktree", ref: `arise/${name}` };
    },
    async workdirs() {
      return workdirs.map((w) => ({ ...w }));
    },
    async dirty(dir) {
      return dirty.has(dir);
    },
    async save() {
      calls.push("ws:commit");
      return true;
    },
    async diff() {
      return "diff";
    },
    async update() {
      calls.push("ws:rebase");
      return opts.publishConflict ? { ok: false, reason: "rebase conflict" } : { ok: true };
    },
    async publish() {
      calls.push("ws:rebase");
      if (opts.publishConflict) return { ok: false, reason: "rebase conflict" };
      calls.push("ws:push");
      return { ok: true };
    },
    async headSha() {
      return "sha1";
    },
    async ahead() {
      return aheadQueue.shift() ?? 1;
    },
    async release() {
      return { removed: true };
    },
    vars: (ref): Record<string, string> => {
      if (ref === null) return {};
      return { branch: ref, "quest.branch": ref, "repo.branch": ref };
    },
    links: [
      {
        id: "fake.autoSave",
        async after(call) {
          if (call.write) await repo.save(call.dir, call.checkpoint ?? `quest: ${call.stepId}`);
        },
      },
    ],
  };
  const agent: FakeRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async runAgent(a) {
      calls.push(`agent:${a.agent}`);
      prompts.push({ agent: a.agent, prompt: a.prompt });
      if (opts.throwOnAgent === a.agent) throw new Error(`${a.agent} crashed`);
      const text = scripted(a.agent);
      return { sessionId: `s-${a.questId}`, text, costUsd: 0.1, tokens: 100, needsInput: needsInput.has(a.agent) };
    },
    async *start(req) {
      try {
        const result = await agent.runAgent({
          questId: req.questId,
          directory: req.directory,
          agent: req.agent,
          model: req.model,
          prompt: req.prompt,
          binding: req.binding,
          ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
          ...(req.step === undefined ? {} : { step: req.step }),
          ...(req.outputSchema === undefined ? {} : { outputSchema: req.outputSchema }),
          ...(req.runtimeOptions === undefined ? {} : { runtimeOptions: req.runtimeOptions }),
          ...(req.onSession === undefined ? {} : { onSession: req.onSession }),
        });
        if (result.text !== "") yield { type: "text", text: result.text };
        yield { type: "cost", usd: result.costUsd, tokens: result.tokens };
        if (result.needsInput === true) yield { type: "needs_input", question: result.text };
        yield { type: "done", runId: result.sessionId };
      } catch (error) {
        yield { type: "error", message: error instanceof Error ? error.message : String(error) };
        yield { type: "done", runId: req.runId };
      }
    },
    async abort() {},
    async send(sessionId, text) {
      sent.push({ sessionId, text });
    },
  };
  const runtimeRegistry = new RuntimeRegistry().register(agent);
  const ports: EnginePorts = {
    script: {
      async run(a) {
        scriptCalls.push(a);
        const r = opts.script?.(a) ?? {};
        return { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false, ...r };
      },
    },
    runtime: agent,
    repo,
    workdir: {
      async ensure(dir) {
        scratch.created.push(dir);
        mkdirSync(dir, { recursive: true });
      },
      async remove(dir) {
        scratch.removed.push(dir);
        rmSync(dir, { recursive: true, force: true });
      },
    },
    shell: {
      async run() {
        const ok = shellQueue.shift() ?? true;
        calls.push(`shell:${ok}`);
        return { ok, summary: ok ? "all green" : "tests failed", results: [] };
      },
    },
  };
  return {
    ports,
    agent,
    runtimeRegistry,
    calls,
    prompts,
    notes,
    scriptCalls,
    sent,
    needsInput,
    workdirs,
    dirty,
    scratch,
    channels,
    channel,
  };
}

export interface FakeRuntime extends AgentRuntime {
  runAgent(args: AgentRunArgs): Promise<AgentRunResult>;
  send(sessionId: string, text: string): Promise<void>;
  activityAt?(sessionId: string): number | undefined;
}
