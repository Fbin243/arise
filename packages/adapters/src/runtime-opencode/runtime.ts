import type {
  ActivityLine,
  AgentEvent,
  AgentRunArgs,
  AgentRunResult,
  AgentRuntime,
  AgentStartRequest,
  RuntimePort,
  TranscriptPort,
} from "@arise/sdk/ports";
import { FULL_RUNTIME_CAPS, createEventStream } from "@arise/sdk/ports";
import { renderSystem } from "@arise/core";
import { ACTIVITY_EVENT_TYPES, createActivityState, toActivity, toAgentEvent, type ActivityEvent } from "./activity.js";
import { createMcpAttacher } from "../mcp-attach.js";
import { connectService, type Host } from "../opencode-client.js";
import { createOpenCodeTranscript } from "./transcript.js";
import { contextMessages } from "../context-messages.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface OpenCodeRuntimeOptions {
  onActivity?: (line: ActivityLine) => void;
  host?: Host;
}

export type Completer = (model: string, prompt: string) => Promise<string>;

export interface OpenCodeRuntime extends AgentRuntime, RuntimePort, TranscriptPort {
  complete: Completer;
  close(): Promise<void>;
}

function splitModel(model: string): { providerID: string; id: string } {
  const i = model.indexOf("/");
  if (i < 0) throw new Error(`model must be provider/model: ${model}`);
  return { providerID: model.slice(0, i), id: model.slice(i + 1) };
}

interface Owner {
  questId: string;
  agent: string;
}

function sessionOf(event: { data?: unknown }): string | undefined {
  const data = event.data;
  if (typeof data !== "object" || data === null) return undefined;
  const rec = data as Record<string, unknown>;
  return typeof rec["sessionID"] === "string" ? rec["sessionID"] : undefined;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isActivityEvent(event: { type: string }): event is ActivityEvent {
  return (ACTIVITY_EVENT_TYPES as readonly string[]).includes(event.type);
}

interface Watch {
  owners: Map<string, Owner>;
  buffers: Map<string, { push(item: AgentEvent): void }>;
  touched: Map<string, number>;
  activityState: ReturnType<typeof createActivityState>;
  agentState: ReturnType<typeof createActivityState>;
  emit: ((line: ActivityLine) => void) | undefined;
}

function noteActivity(event: ActivityEvent, id: string | undefined, watch: Watch): void {
  const mapped = toActivity(event, watch.activityState);
  if (mapped !== null && watch.emit !== undefined) {
    const owner = watch.owners.get(mapped.sessionID);
    if (owner !== undefined && mapped.text.trim() !== "") watch.emit({ ...owner, kind: mapped.kind, text: mapped.text, ts: mapped.ts });
  }
  const agentEvent = toAgentEvent(event, watch.agentState);
  if (agentEvent !== null && id !== undefined) watch.buffers.get(id)?.push(agentEvent);
}

function watchActivity(host: Host, watch: Watch): void {
  void (async () => {
    const stream = host.event.subscribe({ types: [...ACTIVITY_EVENT_TYPES] });
    for await (const event of stream) {
      if (event.type === "server.connected") continue;
      const id = sessionOf(event);
      if (id !== undefined) watch.touched.set(id, Date.now());
      if (isActivityEvent(event)) noteActivity(event, id, watch);
    }
  })().then(undefined, (err: unknown) => {
    watch.emit?.({ questId: "", agent: "opencode", kind: "error", text: errorText(err), ts: Date.now() });
  });
}

const PING_TIMEOUT_MS = 5000;

const WAIT_RETRIES = 20;

function argsOf(req: AgentStartRequest): AgentRunArgs {
  return {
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
  };
}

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

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions = {}): Promise<OpenCodeRuntime> {
  const host = opts.host ?? (await connectService());
  const lastCost = new Map<string, number>();
  const lastTokens = new Map<string, number>();
  const owners = new Map<string, Owner>();
  const touched = new Map<string, number>();
  const sessions = new Map<string, string>();
  const buffers = new Map<string, { push(item: AgentEvent): void }>();
  const transcripts = createOpenCodeTranscript(host);
  const attachMcps = createMcpAttacher(host);
  watchActivity(host, {
    owners,
    buffers,
    touched,
    activityState: createActivityState(),
    agentState: createActivityState(),
    emit: opts.onActivity,
  });

  async function sessionFor(a: AgentRunArgs): Promise<string> {
    const model = splitModel(a.model);
    await attachMcps(a.directory, a.binding.mcps);
    if (a.sessionId !== undefined) {
      await host.sessions.switchModel({ sessionID: a.sessionId, model });
      return a.sessionId;
    }
    const created = await host.sessions.create({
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
    });
    return created.id;
  }

  async function resultOf(a: AgentRunArgs, sessionID: string): Promise<AgentRunResult> {
    const info = await host.sessions.get({ sessionID });
    const totalTokens = info.tokens.input + info.tokens.output + info.tokens.reasoning;
    const costDelta = info.cost - (lastCost.get(sessionID) ?? 0);
    const tokenDelta = totalTokens - (lastTokens.get(sessionID) ?? 0);
    lastCost.set(sessionID, info.cost);
    lastTokens.set(sessionID, totalTokens);
    const messages = contextMessages(await host.sessions.context({ sessionID }));
    const assistants = messages.filter((m) => m.type === "assistant");
    const last = assistants[assistants.length - 1];
    const text = (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
    if (info.outcome === "failed") {
      const failure = [...messages].reverse().find((m) => m.error !== undefined)?.error;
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

  async function run(req: AgentStartRequest, stream: { emit(item: AgentEvent): void }): Promise<void> {
    const a = argsOf(req);
    const sessionID = await sessionFor(a);
    sessions.set(req.runId, sessionID);
    owners.set(sessionID, { questId: a.questId, agent: a.agent });
    touched.set(sessionID, Date.now());
    let sawText = false;
    const live = {
      push(item: AgentEvent) {
        if (item.type === "text") sawText = true;
        stream.emit(item);
      },
    };
    buffers.set(sessionID, live);
    a.onSession?.(sessionID);
    const system = renderSystem(a.binding);
    await host.sessions.prompt({ sessionID, text: system === "" ? a.prompt : `${system}\n\n${a.prompt}` });
    await waitPatiently(host, sessionID);
    const result = await resultOf(a, sessionID);
    buffers.delete(sessionID);
    if (!sawText && result.text !== "") stream.emit({ type: "text", text: result.text });
    stream.emit({ type: "cost", usd: result.costUsd, tokens: result.tokens });
    if (result.needsInput === true) stream.emit({ type: "needs_input", question: result.text });
    stream.emit({ type: "done", runId: result.sessionId });
  }

  async function complete(modelRef: string, prompt: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "arise-complete-"));
    const sessionID: string = (
      await host.sessions.create({ title: "arise:complete", model: splitModel(modelRef), location: { directory: dir } })
    ).id;
    await host.sessions.prompt({ sessionID, text: prompt });
    await host.sessions.wait({ sessionID });
    const messages = contextMessages(await host.sessions.context({ sessionID }));
    const last = messages.filter((m) => m.type === "assistant").pop();
    await rm(dir, { recursive: true, force: true });
    return (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
  }

  return {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    complete,
    start(req) {
      const stream = createEventStream<AgentEvent>();
      void run(req, stream).then(
        () => {
          stream.close();
        },
        (error: unknown) => {
          stream.emit({ type: "error", message: errorText(error) });
          stream.emit({ type: "done", runId: req.runId });
          stream.close();
        },
      );
      return stream;
    },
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
      const id = sessions.get(sessionId) ?? sessionId;
      await host.sessions.interrupt({ sessionID: id });
    },
    async close() {
      await host.close();
    },
  };
}
