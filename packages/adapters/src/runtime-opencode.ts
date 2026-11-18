import {
  type ActivityLine,
  type AgentRunArgs,
  type AgentRunResult,
  renderSystem,
  type RuntimePort,
  type TranscriptPort,
} from "@arise/core";
import { execa } from "execa";
import { ACTIVITY_EVENT_TYPES, createActivityState, toActivity } from "./activity-map.js";
import { createMcpAttacher } from "./mcp-attach.js";
import { connectService, type Host } from "./opencode-client.js";
import { createOpenCodeTranscript } from "./transcript-opencode.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface OpenCodeRuntimeOptions {
  onActivity?: (line: ActivityLine) => void;
}

export type Completer = (model: string, prompt: string) => Promise<string>;

export interface OpenCodeRuntime extends RuntimePort, TranscriptPort {
  complete: Completer;
  close(): Promise<void>;
}

interface ContextMessage {
  type: string;
  content?: { type: string; text?: string }[];
}

function splitModel(model: string): { providerID: string; id: string } {
  const i = model.indexOf("/");
  if (i < 0) throw new Error(`model must be provider/model: ${model}`);
  return { providerID: model.slice(0, i), id: model.slice(i + 1) };
}

async function porcelain(dir: string): Promise<string> {
  const r = await execa("git", ["status", "--porcelain"], { cwd: dir, reject: false });
  return r.stdout;
}

interface Owner {
  questId: string;
  agent: string;
}

function sessionOf(event: { data?: unknown }): string | undefined {
  const data = event.data;
  if (typeof data !== "object" || data === null) return undefined;
  const id = (data as { sessionID?: unknown }).sessionID;
  return typeof id === "string" ? id : undefined;
}

function watchActivity(
  host: Host,
  owners: Map<string, Owner>,
  touched: Map<string, number>,
  emit: ((line: ActivityLine) => void) | undefined,
): void {
  const state = createActivityState();
  void (async () => {
    const stream = host.event.subscribe({ types: [...ACTIVITY_EVENT_TYPES] });
    for await (const event of stream) {
      if (event.type === "server.connected") continue;
      const id = sessionOf(event);
      if (id !== undefined) touched.set(id, Date.now());
      const mapped = toActivity(event, state);
      if (mapped === null || emit === undefined) continue;
      const owner = owners.get(mapped.sessionID);
      if (owner !== undefined && mapped.text.trim() !== "") emit({ ...owner, kind: mapped.kind, text: mapped.text, ts: mapped.ts });
    }
  })().catch(() => undefined);
}

const PING_TIMEOUT_MS = 5000;

const WAIT_RETRIES = 20;

async function waitPatiently(host: Host, sessionID: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await host.sessions.wait({ sessionID });
      return;
    } catch (e) {
      if (attempt >= WAIT_RETRIES) throw e;
    }
  }
}

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions): Promise<OpenCodeRuntime> {
  const host = await connectService();
  const lastCost = new Map<string, number>();
  const lastTokens = new Map<string, number>();
  const owners = new Map<string, Owner>();
  const touched = new Map<string, number>();
  const transcripts = createOpenCodeTranscript(host);
  const attachMcps = createMcpAttacher(host);
  watchActivity(host, owners, touched, opts.onActivity);

  async function runAgent(a: AgentRunArgs): Promise<AgentRunResult> {
    const model = splitModel(a.model);
    await attachMcps(a.directory, a.binding.mcps);
    const sessionID: string =
      a.sessionId ??
      (
        await host.sessions.create({
          title: `${a.agent}:${a.questId.slice(0, 8)}`,
          model,
          location: { directory: a.directory },
          metadata: {
            questId: a.questId,
            agent: a.agent,
            step: a.step ?? null,
            skills: a.binding.skills.map((x) => x.id),
            tools: a.binding.tools.map((x) => x.id),
            mcps: a.binding.mcps.map((x) => x.id),
          },
        })
      ).id;
    owners.set(sessionID, { questId: a.questId, agent: a.agent });
    touched.set(sessionID, Date.now());
    a.onSession?.(sessionID);
    if (a.sessionId) await host.sessions.switchModel({ sessionID, model });
    const guarded = a.binding.access === "read-only";
    const before = guarded ? await porcelain(a.directory) : "";
    const system = renderSystem(a.binding);
    await host.sessions.prompt({ sessionID, text: system === "" ? a.prompt : `${system}\n\n${a.prompt}` });
    await waitPatiently(host, sessionID);
    if (guarded) {
      const after = await porcelain(a.directory);
      if (after !== before) {
        if (before === "") {
          await execa("git", ["reset", "--hard"], { cwd: a.directory });
          await execa("git", ["clean", "-fd"], { cwd: a.directory });
        }
        throw new Error(`read-only agent ${a.agent} modified the worktree`);
      }
    }
    const info = await host.sessions.get({ sessionID });
    const totalTokens = info.tokens.input + info.tokens.output + info.tokens.reasoning;
    const costDelta = info.cost - (lastCost.get(sessionID) ?? 0);
    const tokenDelta = totalTokens - (lastTokens.get(sessionID) ?? 0);
    lastCost.set(sessionID, info.cost);
    lastTokens.set(sessionID, totalTokens);
    const messages = (await host.sessions.context({ sessionID })) as unknown as ContextMessage[];
    const assistants = messages.filter((m) => m.type === "assistant");
    const last = assistants[assistants.length - 1];
    const text = (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
    if (info.outcome === "failed") {
      const failure = [...(messages as unknown as { error?: { message?: string } }[])].reverse().find((m) => m.error)?.error?.message;
      throw new Error(`agent ${a.agent} failed${failure ? `: ${failure}` : ""}`);
    }
    return {
      sessionId: sessionID,
      text,
      costUsd: Math.max(costDelta, 0),
      tokens: Math.max(tokenDelta, 0),
      needsInput: /^NEEDS_INPUT:/m.test(text),
      model: a.model,
    };
  }

  async function complete(modelRef: string, prompt: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "arise-complete-"));
    const sessionID: string = (
      await host.sessions.create({ title: "arise:complete", model: splitModel(modelRef), location: { directory: dir } })
    ).id;
    await host.sessions.prompt({ sessionID, text: prompt });
    await host.sessions.wait({ sessionID });
    const messages = (await host.sessions.context({ sessionID })) as unknown as ContextMessage[];
    const last = messages.filter((m) => m.type === "assistant").pop();
    await rm(dir, { recursive: true, force: true });
    return (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
  }

  return {
    complete,
    runAgent,
    transcript: (questId, known) => transcripts.transcript(questId, known),
    async send(sessionId, text) {
      await host.sessions.prompt({ sessionID: sessionId, text });
    },
    activityAt: (sessionId) => touched.get(sessionId),
    async ping() {
      const limit = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("opencode did not answer within 5s")), PING_TIMEOUT_MS).unref(),
      );
      await Promise.race([host.sessions.list({ limit: 1 }), limit]);
    },
    async abort(sessionId) {
      await host.sessions.interrupt({ sessionID: sessionId });
    },
    async close() {
      await host.close();
    },
  };
}
