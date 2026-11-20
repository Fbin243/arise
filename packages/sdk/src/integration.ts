import type { z } from "zod";
import type { BusEvent, EmitOptions, HostRepo, Host } from "./host.js";
import type { NotifierPort, NotifyEvent, Ports } from "./ports.js";

export const API_VERSION = 1;

export type OutcomeKind = "success" | "fail" | "changes" | "wait" | "halt" | "timeout" | "retry" | "pause";

export interface StepOutcome {
  kind: OutcomeKind;
  detail: string;
}

export const outcome = (kind: OutcomeKind, detail = ""): StepOutcome => ({ kind, detail });

export type Lane = "needs_you" | "working" | "waiting" | "ready" | "cleared";

export interface StatusHint {
  status: string;
  lane: Lane;
}

export interface FactsApi {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
  all(): Record<string, unknown>;
}

export interface QuestSnapshot {
  id: string;
  repoId: string;
  repoPath: string;
  title: string;
  prompt: string;
  branch: string | null;
  worktree: string | null;
  pipeline: string;
  sessionId: string | null;
  stage: string;
  fixLoops: number;
  needsHuman: boolean;
}

export interface BotInfo {
  id: string;
  name?: string;
  model: string;
  access: "read-only" | "worktree-write";
}

export interface StepInfo {
  id: string;
  stage: string;
  bot?: string;
  prompt: string;
  commit?: string;
  skills: string[];
  tools: string[];
  mcps: string[];
}

export interface StepInput {
  prompt: string;
  commit?: string;
}

export interface PipelineInfo {
  id: string;
  description: string;
}

export interface AgentOptions {
  session?: string;
}

export interface StepContext<O = unknown, C = unknown> {
  quest(): QuestSnapshot;
  step: StepInfo;
  options: O;
  config: C;
  input: StepInput | undefined;
  entering: boolean;
  ports: Ports;
  facts: FactsApi;
  limits: { maxFixLoops: number };
  baseBranch: string;
  env(name: string): string | undefined;
  dir(): string;
  repoPath(): string;
  render(template: string, extra?: Record<string, string>): Promise<string>;
  bot(ref: string): BotInfo | undefined;
  pipelines(): PipelineInfo[];
  repos(): HostRepo[];
  agent(botRef: string, prompt: string, opts?: AgentOptions): Promise<string>;
  commit(message: string): Promise<boolean>;
  diff(): Promise<string>;
  rebaseAndPush(): Promise<boolean>;
  block(reason: string): Promise<void>;
  needsHuman(reason: string, actions?: NotifyEvent["actions"]): Promise<void>;
  bail(): Promise<boolean>;
  bumpLoop(max: number, exhausted: string): Promise<boolean>;
  event(kind: string, detail: string): void;
  emit(name: string, payload: Record<string, unknown>, opts?: EmitOptions): boolean;
  notify(e: Omit<NotifyEvent, "questId">): Promise<void>;
  hint(hint: StatusHint | null): void;
  pauseClock(): void;
  resumeClock(): void;
}

export type StepSignal = { kind: "approve" } | { kind: "accept" } | { kind: "answer"; text: string } | { kind: "feedback"; text: string };

export interface SignalResult {
  handled: boolean;
  error?: string;
  status?: "success" | "changes";
  detail?: string;
  rerun?: boolean;
}

export interface StepDefinition<C = unknown> {
  schema: z.ZodTypeAny;
  parallelSafe: boolean;
  run(ctx: StepContext<unknown, C>): Promise<StepOutcome>;
  signal?(ctx: StepContext<unknown, C>, signal: StepSignal): Promise<SignalResult>;
}

export interface StepSpec<O, C> {
  schema: z.ZodType<O, z.ZodTypeDef, unknown>;
  parallelSafe?: boolean;
  run(ctx: StepContext<O, C>): Promise<StepOutcome>;
  signal?(ctx: StepContext<O, C>, signal: StepSignal): Promise<SignalResult>;
}

export function defineStep<O, C = unknown>(spec: StepSpec<O, C>): StepDefinition<C> {
  const { signal } = spec;
  return {
    schema: spec.schema,
    parallelSafe: spec.parallelSafe ?? false,
    run: (ctx) => spec.run({ ...ctx, options: spec.schema.parse(ctx.options) }),
    ...(signal === undefined
      ? {}
      : { signal: (ctx: StepContext<unknown, C>, s: StepSignal) => signal({ ...ctx, options: spec.schema.parse(ctx.options) }, s) }),
  };
}

export interface EmittedEvent {
  name: string;
  payload: Record<string, unknown>;
  key?: string;
}

export interface ProbeContext<O = unknown, C = unknown> {
  options: O;
  config: C;
  ports: Ports;
  env(name: string): string | undefined;
  repoPath: string | undefined;
  quest: { id: string; facts: FactsApi; hint(hint: StatusHint | null): void } | undefined;
  now: number;
}

export interface ProbeDefinition<C = unknown> {
  schema: z.ZodTypeAny;
  run(ctx: ProbeContext<unknown, C>): Promise<EmittedEvent[]>;
}

export interface ProbeSpec<O, C> {
  schema: z.ZodType<O, z.ZodTypeDef, unknown>;
  run(ctx: ProbeContext<O, C>): Promise<EmittedEvent[]>;
}

export function defineProbe<O, C = unknown>(spec: ProbeSpec<O, C>): ProbeDefinition<C> {
  return { schema: spec.schema, run: (ctx) => spec.run({ ...ctx, options: spec.schema.parse(ctx.options) }) };
}

export interface WebhookRequest {
  headers: Record<string, string>;
  raw: string;
  secret: string | undefined;
}

export interface WebhookParseContext<C = unknown> {
  config: C;
  env(name: string): string | undefined;
  repos(): HostRepo[];
}

export interface WebhookParse {
  deliveryId?: string;
  repoPath?: string;
  events: EmittedEvent[];
}

export interface WebhookProvider<C = unknown> {
  verify?(req: WebhookRequest): Promise<boolean>;
  parse(req: WebhookRequest & { payload: unknown }, ctx: WebhookParseContext<C>): Promise<WebhookParse>;
}

export interface IntegrationHandle {
  stop(): Promise<void>;
  notifier?: NotifierPort;
}

export type IntegrationPorts = Partial<Pick<Ports, "notifier" | "runtime" | "workspace" | "shell">>;

export interface IntegrationDefinition<C = unknown> {
  id: string;
  apiVersion: number;
  description?: string;
  configSchema?: z.ZodType<C, z.ZodTypeDef, unknown>;
  requiredEnv?: readonly string[];
  defaultPipeline?: string;
  outputs?: readonly string[];
  steps?: Record<string, StepDefinition<C>>;
  probes?: Record<string, ProbeDefinition<C>>;
  events?: Record<string, z.ZodTypeAny>;
  webhooks?: Record<string, WebhookProvider<C>>;
  ports?: IntegrationPorts;
  setup?(host: Host, config: C): Promise<IntegrationHandle>;
}

export type Integration = IntegrationDefinition<unknown>;

export function defineIntegration<C = unknown>(def: IntegrationDefinition<C>): Integration {
  return def as unknown as Integration;
}

export type { BusEvent };
