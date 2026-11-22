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
  env?: (name: string) => string | undefined;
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

function textOf(content: { type: string; text?: string | undefined }[] | undefined): string {
  return (content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}

class OpenCodeSessions implements OpenCodeRuntime {
  readonly id = "opencode";
  readonly capabilities = FULL_RUNTIME_CAPS;
  private readonly lastCost = new Map<string, number>();
  private readonly lastTokens = new Map<string, number>();
  private readonly owners = new Map<string, Owner>();
  private readonly touched = new Map<string, number>();
  private readonly sessions = new Map<string, string>();
  private readonly buffers = new Map<string, { push(item: AgentEvent): void }>();
  private readonly transcripts: ReturnType<typeof createOpenCodeTranscript>;
  private readonly attachMcps: ReturnType<typeof createMcpAttacher>;

  constructor(
    private readonly host: Host,
    opts: OpenCodeRuntimeOptions,
  ) {
    this.transcripts = createOpenCodeTranscript(host);
    this.attachMcps = createMcpAttacher(host, opts.env ?? (() => undefined));
    watchActivity(host, {
      owners: this.owners,
      buffers: this.buffers,
      touched: this.touched,
      activityState: createActivityState(),
      agentState: createActivityState(),
      emit: opts.onActivity,
    });
  }

  private async sessionFor(a: AgentRunArgs): Promise<string> {
    const model = splitModel(a.model);
    await this.attachMcps(a.directory, a.binding.mcps);
    if (a.sessionId !== undefined) {
      await this.host.sessions.switchModel({ sessionID: a.sessionId, model });
      return a.sessionId;
    }
    const created = await this.host.sessions.create({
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

  private async resultOf(a: AgentRunArgs, sessionID: string): Promise<AgentRunResult> {
    const info = await this.host.sessions.get({ sessionID });
    const totalTokens = info.tokens.input + info.tokens.output + info.tokens.reasoning;
    const costDelta = info.cost - (this.lastCost.get(sessionID) ?? 0);
    const tokenDelta = totalTokens - (this.lastTokens.get(sessionID) ?? 0);
    this.lastCost.set(sessionID, info.cost);
    this.lastTokens.set(sessionID, totalTokens);
    const messages = contextMessages(await this.host.sessions.context({ sessionID }));
    const assistants = messages.filter((m) => m.type === "assistant");
    const text = textOf(assistants[assistants.length - 1]?.content);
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

  private async run(req: AgentStartRequest, stream: { emit(item: AgentEvent): void }): Promise<void> {
    const a = argsOf(req);
    const sessionID = await this.sessionFor(a);
    this.sessions.set(req.runId, sessionID);
    this.owners.set(sessionID, { questId: a.questId, agent: a.agent });
    this.touched.set(sessionID, Date.now());
    let sawText = false;
    this.buffers.set(sessionID, {
      push(item: AgentEvent) {
        if (item.type === "text") sawText = true;
        stream.emit(item);
      },
    });
    a.onSession?.(sessionID);
    const system = renderSystem(a.binding);
    await this.host.sessions.prompt({ sessionID, text: system === "" ? a.prompt : `${system}\n\n${a.prompt}` });
    await waitPatiently(this.host, sessionID);
    const result = await this.resultOf(a, sessionID);
    this.buffers.delete(sessionID);
    if (!sawText && result.text !== "") stream.emit({ type: "text", text: result.text });
    stream.emit({ type: "cost", usd: result.costUsd, tokens: result.tokens });
    if (result.needsInput === true) stream.emit({ type: "needs_input", question: result.text });
    stream.emit({ type: "done", runId: result.sessionId });
  }

  complete = async (modelRef: string, prompt: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), "arise-complete-"));
    const sessionID: string = (
      await this.host.sessions.create({ title: "arise:complete", model: splitModel(modelRef), location: { directory: dir } })
    ).id;
    await this.host.sessions.prompt({ sessionID, text: prompt });
    await this.host.sessions.wait({ sessionID });
    const messages = contextMessages(await this.host.sessions.context({ sessionID }));
    const last = messages.filter((m) => m.type === "assistant").pop();
    await rm(dir, { recursive: true, force: true });
    return textOf(last?.content);
  };

  start(req: AgentStartRequest) {
    const stream = createEventStream<AgentEvent>();
    void this.run(req, stream).then(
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
  }

  transcript = (questId: string, known: string[]) => this.transcripts.transcript(questId, known);

  async send(sessionId: string, text: string): Promise<void> {
    await this.host.sessions.prompt({ sessionID: sessionId, text });
  }

  activityAt = (sessionId: string): number | undefined => this.touched.get(sessionId);

  async ping(): Promise<void> {
    const limit = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("opencode did not answer within 5s")), PING_TIMEOUT_MS).unref(),
    );
    await Promise.race([this.host.sessions.list({ limit: 1 }), limit]);
  }

  async abort(sessionId: string): Promise<void> {
    await this.host.sessions.interrupt({ sessionID: this.sessions.get(sessionId) ?? sessionId });
  }

  async close(): Promise<void> {
    await this.host.close();
  }
}

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions = {}): Promise<OpenCodeRuntime> {
  return new OpenCodeSessions(opts.host ?? (await connectService()), opts);
}
