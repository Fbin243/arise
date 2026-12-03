import type {
  ActivityLine,
  AgentEvent,
  AgentRunArgs,
  AgentRunResult,
  AgentRuntime,
  AgentStartRequest,
  RuntimePort,
  TranscriptPort,
  TranscriptPagesPort,
} from "@arise/sdk/ports";
import { FULL_RUNTIME_CAPS, createEventStream } from "@arise/sdk/ports";
import { ACTIVITY_EVENT_TYPES, createActivityState, toActivity, toAgentEvent, type ActivityEvent } from "./activity.js";
import { connectService, type Host } from "../opencode-client.js";
import { OpenCodeMissingError } from "./server.js";
import { OPENCODE_UNAVAILABLE, unavailableHost } from "./unavailable.js";
import { ancestorWarner } from "./ancestors.js";
import { ReloadGate } from "./gate.js";
import { watchPermissions } from "./guard.js";
import { agentName, permissions, type Profile } from "./policy.js";
import { createOpenCodeTranscript } from "./transcript.js";
import { createOpenCodeTranscriptPages } from "./transcript-pages.js";
import { contextMessages } from "../context-messages.js";
import { sessionCost, type PriceMessage } from "./pricing.js";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isQuotaError } from "../provider-profiles.js";
import { claudeQuota } from "../claude-quota.js";
import { createRuntimeForms } from "./forms.js";
import { readResult } from "./read-result.js";
import { responsePrompt } from "./result.js";
import type { AriseConfig } from "@arise/core";

export interface OpenCodeRuntimeOptions {
  priceMessage?: PriceMessage;
  onActivity?: (line: ActivityLine) => void;
  host?: Host;
  env?: (name: string) => string | undefined;
  inheritedEnv?: NodeJS.ProcessEnv;
  home?: string;
  contextLimits?: AriseConfig["contextLimits"] | undefined;
  warn?: (message: string) => void;
}

export type Completer = (model: string, prompt: string) => Promise<string>;

export interface OpenCodeRuntime extends AgentRuntime, RuntimePort, TranscriptPagesPort, TranscriptPort {
  readonly forms: ReturnType<typeof createRuntimeForms>;
  complete: Completer;
  close(): Promise<void>;
  readonly host: Host;
  configure(profiles: Profile[]): void;
}

function profileOf(a: AgentRunArgs): Profile {
  const options = a.runtimeOptions?.["tools"];
  const tools: Record<string, boolean> = {};
  if (typeof options === "object" && options !== null) {
    for (const [key, value] of Object.entries(options)) if (typeof value === "boolean") tools[key] = value;
  }
  return { id: a.agent, model: a.model, binding: a.binding, tools };
}

function splitModel(model: string): { providerID: string; id: string; variant?: string } {
  const i = model.indexOf("/");
  if (i < 0) throw new Error(`model must be provider/model: ${model}`);
  const separator = model.indexOf("#", i + 1);
  const id = model.slice(i + 1, separator < 0 ? undefined : separator);
  const variant = separator < 0 ? undefined : model.slice(separator + 1);
  return { providerID: model.slice(0, i), id, ...(variant === undefined ? {} : { variant }) };
}

interface Owner {
  questId: string;
  agent: string;
  provider?: string;
  credential?: string;
  rotation?: Promise<string | undefined>;
  reported?: Map<string, Promise<string | undefined>>;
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
  if (agentEvent !== null && id !== undefined && agentEvent.type !== "error") watch.buffers.get(id)?.push(agentEvent);
}

async function noteQuota(host: Host, event: ActivityEvent, watch: Watch): Promise<boolean> {
  if (event.type !== "session.retry.scheduled" && event.type !== "session.step.failed") return false;
  const owner = watch.owners.get(event.data.sessionID);
  const error = owner?.provider === "claude-agent" ? claudeQuota(event.data.error) : event.data.error;
  if (!isQuotaError(error)) return false;
  if (!owner?.provider || !owner.credential || host.reportProviderQuota === undefined) return false;
  const reported = owner.reported ?? new Map<string, Promise<string | undefined>>();
  owner.reported = reported;
  const known = reported.get(event.data.assistantMessageID);
  const rotation = known ?? host.reportProviderQuota(owner.provider, error, owner.credential);
  if (known === undefined) {
    reported.set(event.data.assistantMessageID, rotation);
    owner.rotation = rotation;
  }
  const switched = await rotation;
  return owner.provider !== "claude-agent" && switched !== undefined;
}

function watchActivity(host: Host, watch: Watch): void {
  void (async () => {
    const stream = host.event.subscribe({ types: [...ACTIVITY_EVENT_TYPES] });
    for await (const event of stream) {
      if (event.type === "server.connected") continue;
      const id = sessionOf(event);
      if (id !== undefined) watch.touched.set(id, Date.now());
      if (isActivityEvent(event)) {
        await noteQuota(host, event, watch);
        noteActivity(event, id, watch);
      }
    }
  })().then(undefined, (err: unknown) => {
    watch.emit?.({ questId: "", agent: "opencode", kind: "error", text: errorText(err), ts: Date.now() });
  });
}

const PING_TIMEOUT_MS = 5000;

const WAIT_RETRIES = 20;

const CONTINUE_TEXT =
  "Your previous attempt stopped because the account ran out of usage. The account was switched; continue from where you stopped.";

const MAX_SWITCHES = 8;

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

class OpenCodeSessions implements OpenCodeRuntime {
  readonly forms: ReturnType<typeof createRuntimeForms>;
  readonly id = "opencode";
  readonly capabilities = FULL_RUNTIME_CAPS;
  private readonly lastCost = new Map<string, number>();
  private readonly lastTokens = new Map<string, number>();
  private readonly owners = new Map<string, Owner>();
  private readonly touched = new Map<string, number>();
  private readonly sessions = new Map<string, string>();
  private readonly systemPrompts = new Map<string, { agent: string; hash: string }>();
  private readonly activeSessions = new Set<string>();
  private readonly buffers = new Map<string, { push(item: AgentEvent): void }>();
  private readonly transcripts: ReturnType<typeof createOpenCodeTranscript>;
  private readonly transcriptPages: TranscriptPagesPort;
  private readonly stopGuard: () => void;
  private readonly gate = new ReloadGate();
  private readonly warn: (message: string) => void;
  private readonly checkAncestors: (directory: string) => void;
  private readonly onActivity: ((line: ActivityLine) => void) | undefined;
  private readonly completionDirectory: string;
  private readonly priceMessage: PriceMessage;

  constructor(
    readonly host: Host,
    opts: OpenCodeRuntimeOptions,
  ) {
    this.forms = createRuntimeForms(host);
    this.priceMessage = opts.priceMessage ?? (async () => undefined);
    this.completionDirectory = join(opts.home ?? join(homedir(), ".arise"), "runtime", "opencode", "completions");
    this.transcripts = createOpenCodeTranscript(host);
    this.transcriptPages = createOpenCodeTranscriptPages(host.endpoint);
    this.warn = opts.warn ?? (() => undefined);
    this.onActivity = opts.onActivity;
    this.checkAncestors = ancestorWarner(this.warn);
    this.stopGuard = watchPermissions(host, opts.warn ?? (() => undefined));
    watchActivity(host, {
      owners: this.owners,
      buffers: this.buffers,
      touched: this.touched,
      activityState: createActivityState(),
      agentState: createActivityState(),
      emit: opts.onActivity,
    });
  }

  private async sessionFor(a: AgentRunArgs, profile: Profile): Promise<string> {
    const model = splitModel(a.model);
    const rules = permissions(profile);
    const prefix = a.questId.slice(0, 8);
    const metadata = {
      questId: a.questId,
      agent: a.agent,
      step: a.step ?? null,
      skills: a.binding.skills.map((x) => x.id),
      tools: a.binding.tools.map((x) => x.id),
      mcps: a.binding.mcps.map((x) => x.id),
    };
    if (a.sessionId !== undefined) {
      await this.host.sessions.switchAgent({ sessionID: a.sessionId, agent: agentName(a.agent) });
      await this.host.sessions.update({ sessionID: a.sessionId, title: `quest:${prefix}`, metadata, permissions: rules });
      await this.host.sessions.switchModel({ sessionID: a.sessionId, model });
      return a.sessionId;
    }
    const created = await this.host.sessions.create({
      title: `${a.agent}:${prefix}`,
      model,
      agent: agentName(a.agent),
      permissions: rules,
      location: { directory: a.directory },
      metadata,
    });
    return created.id;
  }

  private async resultOf(a: AgentRunArgs, sessionID: string, promptId: string): Promise<AgentRunResult> {
    const info = await this.host.sessions.get({ sessionID });
    const messages = contextMessages(await this.host.sessions.context({ sessionID }));
    if (info.outcome !== "succeeded") {
      const failure = [...messages].reverse().find((m) => m.error !== undefined)?.error;
      throw new Error(`agent ${a.agent} failed${failure ? `: ${failure}` : ""}`);
    }
    const totalTokens =
      info.tokens.input + info.tokens.output + info.tokens.reasoning + (info.tokens.cache?.read ?? 0) + (info.tokens.cache?.write ?? 0);
    const cost = info.cost > 0 ? info.cost : await sessionCost(this.host, sessionID, this.priceMessage);
    if (info.cost === 0 && cost > 0) {
      this.warn(`Session ${sessionID}: cost estimated using models.dev API token rates, not a subscription invoice`);
    }
    const costDelta = cost - (this.lastCost.get(sessionID) ?? 0);
    const tokenDelta = totalTokens - (this.lastTokens.get(sessionID) ?? 0);
    this.lastCost.set(sessionID, cost);
    this.lastTokens.set(sessionID, totalTokens);
    const { text } = await readResult(this.host, sessionID, promptId);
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
    const profile = profileOf(a);
    const release = await this.gate.enter(
      () => this.host.needsReload?.(profile) ?? false,
      () => this.host.apply?.(profile) ?? Promise.resolve(),
    );
    let reserved = false;
    try {
      if (a.sessionId !== undefined) {
        if (this.activeSessions.has(a.sessionId)) throw new Error("OpenCode session already has an active run");
        this.activeSessions.add(a.sessionId);
        reserved = true;
      }
      const pinned = a.sessionId === undefined ? undefined : this.host.nativeAccounts?.credential(a.sessionId);
      const model = splitModel(a.model);
      const shared = model.providerID === "claude-agent" && a.sessionId !== undefined && pinned === undefined;
      const credential = shared ? undefined : (pinned ?? (await this.host.prepareProvider?.(model.providerID)));
      const owner: Owner = {
        questId: a.questId,
        agent: a.agent,
        provider: model.providerID,
        ...(typeof credential === "string" ? { credential } : {}),
      };
      const execute = () => this.execute(a, profile, { ...req, owner }, stream);
      if (this.host.withProvider) await this.host.withProvider(model.providerID, credential, execute);
      else await execute();
    } finally {
      if (reserved && a.sessionId !== undefined) this.activeSessions.delete(a.sessionId);
      release();
    }
  }

  private async execute(
    a: AgentRunArgs,
    profile: Profile,
    req: AgentStartRequest & { owner: Owner },
    stream: { emit(item: AgentEvent): void },
  ): Promise<void> {
    this.checkAncestors(a.directory);
    if (a.sessionId !== undefined && this.buffers.has(a.sessionId)) throw new Error("OpenCode session already has an active run");
    const sessionID = await this.sessionFor(a, profile);
    this.sessions.set(req.runId, sessionID);
    this.owners.set(sessionID, req.owner);
    this.touched.set(sessionID, Date.now());
    this.buffers.set(sessionID, { push: (item) => stream.emit(item) });
    try {
      a.onSession?.(sessionID);
      const promptId = await this.converse(a, req.owner, sessionID);
      const result = await this.resultOf(a, sessionID, promptId);
      stream.emit({ type: "cost", usd: result.costUsd, tokens: result.tokens });
      stream.emit({
        type: "result",
        runId: req.runId,
        sessionId: sessionID,
        text: result.text,
        status: result.needsInput === true ? "needs_input" : "completed",
      });
      stream.emit({ type: "done", runId: req.runId });
    } finally {
      this.buffers.delete(sessionID);
      this.sessions.delete(req.runId);
    }
  }

  private async submitFirst(a: AgentRunArgs, sessionID: string) {
    const system = a.binding.system.trim();
    const hash = system === "" ? undefined : createHash("sha256").update(system).digest("hex");
    const previous = this.systemPrompts.get(sessionID);
    const prepend = hash !== undefined && (a.sessionId === undefined || previous?.agent !== a.agent || previous.hash !== hash);
    const text = responsePrompt(prepend ? `${system}\n\n${a.prompt}` : a.prompt, a.outputSchema);
    const prompt = await this.host.sessions.prompt({ sessionID, text });
    if (prepend) this.systemPrompts.set(sessionID, { agent: a.agent, hash });
    return prompt;
  }

  private async converse(a: AgentRunArgs, owner: Owner, sessionID: string): Promise<string> {
    for (let switches = 0; ; switches += 1) {
      delete owner.rotation;
      const prompt =
        switches === 0 ? await this.submitFirst(a, sessionID) : await this.host.sessions.prompt({ sessionID, text: CONTINUE_TEXT });
      await waitPatiently(this.host, sessionID);
      const next = await owner.rotation;
      if (owner.provider === "claude-agent") return prompt.id;
      if (next === undefined || next === owner.credential || switches >= MAX_SWITCHES) return prompt.id;
      if ((await this.host.sessions.get({ sessionID })).outcome !== "failed") return prompt.id;
      owner.credential = next;
      this.onActivity?.({
        questId: a.questId,
        agent: a.agent,
        kind: "step",
        text: "Usage limit reached; switched account and continuing.",
        ts: Date.now(),
      });
    }
  }

  complete = async (modelRef: string, prompt: string): Promise<string> => {
    const release = await this.gate.enter(
      () => false,
      () => Promise.resolve(),
    );
    try {
      const credential = await this.host.prepareProvider?.(splitModel(modelRef).providerID);
      const complete = () => this.completeSession(modelRef, prompt, credential);
      return this.host.withProvider
        ? await this.host.withProvider(splitModel(modelRef).providerID, credential, complete)
        : await complete();
    } finally {
      release();
    }
  };

  private async completeSession(modelRef: string, prompt: string, credential?: string): Promise<string> {
    const dir = this.completionDirectory;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const sessionID: string = (
      await this.host.sessions.create({
        title: "arise:complete",
        agent: "arise-complete",
        permissions: [{ action: "*", resource: "*", effect: "deny" }],
        model: splitModel(modelRef),
        location: { directory: dir },
      })
    ).id;
    this.owners.set(sessionID, {
      questId: "",
      agent: "arise-complete",
      provider: splitModel(modelRef).providerID,
      ...(credential === undefined ? {} : { credential }),
    });
    const inbox = await this.host.sessions.prompt({ sessionID, text: prompt });
    await this.host.sessions.wait({ sessionID });
    const info = await this.host.sessions.get({ sessionID });
    if (info.outcome !== "succeeded") throw new Error("OpenCode completion did not succeed");
    return (await readResult(this.host, sessionID, inbox.id)).text;
  }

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
  transcriptPage: TranscriptPagesPort["transcriptPage"] = (input) => this.transcriptPages.transcriptPage(input);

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
    this.stopGuard();
    await this.host.close();
  }

  configure(profiles: Profile[]): void {
    if (!(this.host.configure?.(profiles) ?? false)) return;
    this.gate
      .exclusive(() => this.host.apply?.() ?? Promise.resolve())
      .catch((error: unknown) => {
        this.warn(`OpenCode configuration reload failed: ${errorText(error)}`);
      });
  }
}

async function connectOrDegrade(opts: OpenCodeRuntimeOptions): Promise<Host> {
  const root = join(opts.home ?? join(homedir(), ".arise"), "runtime", "opencode");
  try {
    return await connectService({
      root,
      env: opts.inheritedEnv ?? {},
      lookup: opts.env ?? (() => undefined),
      warn: opts.warn ?? (() => undefined),
      contextLimits: opts.contextLimits,
      settingsFile: join(opts.home ?? join(homedir(), ".arise"), "state", "profile-settings.json"),
    });
  } catch (error) {
    if (!(error instanceof OpenCodeMissingError)) throw error;
    opts.warn?.(`${OPENCODE_UNAVAILABLE}; agent runs that need it will fail until it is installed and the daemon restarts`);
    return unavailableHost(OPENCODE_UNAVAILABLE);
  }
}

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions = {}): Promise<OpenCodeRuntime> {
  return new OpenCodeSessions(opts.host ?? (await connectOrDegrade(opts)), opts);
}
