// ---- action.d.ts ----
import { z } from "zod";
import type { AgentInfo, Capability } from "./caps.js";
import type { StepSignal } from "./signals.js";
export type OutcomeKind = "success" | "fail" | "revise" | "wait" | "halt" | "timeout" | "retry" | "pause";
export interface ActionResult<Out = Record<string, unknown>> {
    kind: OutcomeKind;
    detail: string;
    outputs?: Out;
    needsHuman?: boolean;
}
export declare function outcome(kind: OutcomeKind, detail?: string): ActionResult<never>;
export declare function outcome<Out>(kind: OutcomeKind, detail: string, outputs: Out): ActionResult<Out>;
export interface FactsView {
    get(key: string): unknown;
    all(): Record<string, unknown>;
}
export interface FactsApi extends FactsView {
    set(key: string, value: unknown): void;
    remove(key: string): void;
}
export interface QuestView {
    id: string;
    repoId: string | null;
    repoPath: string | null;
    title: string;
    prompt: string;
    ref: string | null;
    workdir: string | null;
    pipeline: string;
    sessionId: string | null;
    stage: string;
    fixLoops: number;
    needsHuman: boolean;
}
export interface StepInfo {
    id: string;
    stage: string;
    timeoutMin?: number;
    rules: {
        fail: boolean;
        revise: boolean;
        timeout: boolean;
    };
}
export interface StepInput {
    prompt: string;
    checkpoint?: string;
}
export type StepOutputsView = Record<string, Record<string, unknown>>;
export interface StepContext<O = unknown, C = unknown> {
    with: O;
    config: C;
    quest: QuestView;
    step: StepInfo;
    input: StepInput | undefined;
    entering: boolean;
    facts: FactsView;
    steps: StepOutputsView;
    signal: AbortSignal;
    use<I>(cap: Capability<I>): I;
}
export interface SignalResult<Out = Record<string, unknown>> {
    handled: boolean;
    error?: string;
    status?: "success" | "revise" | "fail";
    detail?: string;
    rerun?: boolean;
    event?: {
        kind: string;
        detail: string;
    };
    outputs?: Out;
}
export interface ParallelView {
    agent(ref: string): AgentInfo | undefined;
}
export interface ActionDefinition {
    id: string;
    options: z.ZodTypeAny;
    outputs: z.ZodTypeAny;
    requires: readonly Capability<unknown>[];
    parallelSafe(options: unknown, view: ParallelView): boolean;
    run(ctx: StepContext): Promise<ActionResult>;
    signal?(ctx: StepContext, signal: StepSignal): Promise<SignalResult>;
}
export interface ActionSpec<O, Out, S extends z.ZodTypeAny> {
    id: string;
    options: z.ZodType<O, unknown>;
    outputs?: z.ZodType<Out, unknown>;
    config?: S;
    requires?: readonly Capability<unknown>[];
    parallelSafe?: boolean | ((options: O, view: ParallelView) => boolean);
    run(ctx: StepContext<O, z.infer<S>>): Promise<ActionResult<Out>>;
    signal?(ctx: StepContext<O, z.infer<S>>, signal: StepSignal): Promise<SignalResult<Out>>;
}
export declare function defineAction<O, Out = Record<string, unknown>, S extends z.ZodTypeAny = z.ZodUnknown>(spec: ActionSpec<O, Out, S>): ActionDefinition;
// ---- caps.d.ts ----
import type { BusEvent, EmitOptions } from "./client.js";
import type { NotifyEvent, ShellCommand, ShellResult } from "./port-types.js";
import type { ScriptKind, ScriptOutput } from "./script.js";
export interface Capability<I> {
    readonly id: string;
    readonly impl?: I;
}
export declare function defineCapability<I>(id: string): Capability<I>;
export type Lane = "needs_you" | "working" | "waiting" | "done" | "terminated";
export interface StatusHint {
    status: string;
    lane: Lane;
}
export interface AgentInfo {
    id: string;
    name?: string;
    model: string;
    permissions: {
        workspace: "read" | "write";
    };
}
export interface AgentRunRequest {
    agent: string;
    prompt: string;
    session?: string;
    checkpoint?: string;
    skills?: string[];
    tools?: string[];
    mcps?: string[];
    outputSchema?: Record<string, unknown>;
}
export interface AgentRunOutput {
    text: string;
    output?: Record<string, unknown>;
}
export interface AgentsCap {
    info(ref: string): AgentInfo | undefined;
    run(request: AgentRunRequest): Promise<AgentRunOutput>;
}
export interface EventsCap {
    emit(name: string, payload: Record<string, unknown>, options?: EmitOptions): boolean;
    record(kind: string, detail: string): void;
    since(names: string[], after: number): BusEvent[];
}
export interface HumanCap {
    ask(question: string, choices: string[]): Promise<void>;
    approve(summary: string): Promise<void>;
    block(reason: string): Promise<void>;
    needsHuman(reason: string, actions?: NotifyEvent["actions"]): Promise<void>;
    bail(): Promise<boolean>;
    hint(hint: StatusHint | null): void;
    pauseClock(): void;
    resumeClock(): void;
}
export interface ChannelsCap {
    send(message: Omit<NotifyEvent, "questId">): Promise<void>;
}
export interface ScriptCall {
    run: string;
    args: string[];
    env: Record<string, string>;
    timeoutSec: number;
    cwd: string;
    kind?: ScriptKind;
    input: Record<string, unknown>;
}
export interface ScriptsCap {
    run(call: ScriptCall): Promise<ScriptOutput>;
}
export interface RepoCap {
    available(): boolean;
    dir(): string;
    path(): string;
    base(): string;
    save(message: string): Promise<boolean>;
    diff(): Promise<string>;
    update(): Promise<boolean>;
    publish(): Promise<boolean>;
    headSha(): Promise<string>;
    ahead(): Promise<number>;
}
export interface ShellCap {
    run(commands: ShellCommand[]): Promise<ShellResult>;
}
export interface PipelineInfo {
    id: string;
    description: string;
}
export interface FactsCap {
    set(key: string, value: unknown): void;
    remove(key: string): void;
}
export interface EnvCap {
    get(name: string): string | undefined;
}
export interface PipelinesCap {
    list(): PipelineInfo[];
    start(request: PipelineStart): Promise<string>;
}
export interface PipelineStart {
    pipeline?: string;
    prompt: string;
    repo?: string;
    facts?: Record<string, unknown>;
    labels?: Record<string, string>;
    parent?: string;
}
export declare const caps: {
    agents: Capability<AgentsCap>;
    events: Capability<EventsCap>;
    human: Capability<HumanCap>;
    channels: Capability<ChannelsCap>;
    scripts: Capability<ScriptsCap>;
    repo: Capability<RepoCap>;
    shell: Capability<ShellCap>;
    pipelines: Capability<PipelinesCap>;
    facts: Capability<FactsCap>;
    env: Capability<EnvCap>;
};
// ---- channel-format.d.ts ----
import type { NotifyEvent } from "./port-types.js";
export declare function notifyLabel(e: Pick<NotifyEvent, "kind" | "title">, locale: string): string;
export declare function formatMessage(e: NotifyEvent, locale: string): string;
// ---- client.d.ts ----
import type { ActivityLine, NotifyEvent, SecretsPort } from "./port-types.js";
import type { ProviderAuthPort } from "./provider-auth.js";
export interface QuestOptions {
    repo?: string;
    pipeline?: string;
    facts?: Record<string, unknown>;
    labels?: Record<string, string>;
    parent?: string;
}
export interface QuestControl {
    create(prompt: string, opts: QuestOptions): Promise<string>;
    decide(questId: string, choice: string, note?: string): Promise<void>;
    message(questId: string, text: string): Promise<void>;
    stop(questId: string, reason?: string): Promise<void>;
    restart(questId: string): Promise<void>;
}
export interface ClientLogger {
    info(message: string): void;
    warn(message: string): void;
}
export interface ClientRepo {
    id: string;
    path: string;
    name: string;
}
export interface ClientQuest {
    id: string;
    repoId: string | null;
    title: string;
    status: string;
    working: boolean;
    completed: boolean;
    terminated: boolean;
    updatedAt: number;
    facts: Record<string, unknown>;
}
export interface QuestReader {
    list(): Promise<ClientQuest[]>;
    get(questId: string): Promise<ClientQuest | undefined>;
    logs(questId: string, limit: number): Promise<ActivityLine[]>;
    repos(): Promise<ClientRepo[]>;
}
export interface BusEvent {
    id: string;
    name: string;
    key: string | null;
    payload: Record<string, unknown>;
    source: string;
    createdAt: number;
}
export interface EmitOptions {
    key?: string;
}
export interface EventEmitter {
    emit(name: string, payload: Record<string, unknown>, opts?: EmitOptions): boolean;
    onEvent(name: string, listener: (event: BusEvent) => void): () => void;
    notify(e: NotifyEvent): Promise<void>;
    annotate(questId: string, kind: string, detail: string): void;
}
export interface ChangeFeed {
    onQuestChange(listener: (questIds: string[]) => void): () => void;
    onActivity(listener: (line: ActivityLine) => void): () => void;
    onRepoAdded(listener: (repo: ClientRepo) => void): () => void;
    onPublicUrl(listener: (url: string) => void): () => void;
    publicUrl(): string | undefined;
}
export interface ClientParts {
    control: QuestControl;
    reader: QuestReader;
    events: EventEmitter;
    feed: ChangeFeed;
}
export type ClientPart = keyof ClientParts;
export interface ClientContext {
    secrets: SecretsPort;
    log: ClientLogger;
    locale: string;
    providers: ProviderAuthPort;
    apiUrl: string;
}
export type AriseClient<Parts extends ClientPart = ClientPart> = Pick<ClientParts, Parts> & ClientContext;
// ---- event-stream.d.ts ----
export interface EventStream<T> {
    emit(item: T): void;
    close(): void;
    [Symbol.asyncIterator](): AsyncIterator<T>;
}
export declare function createEventStream<T>(): EventStream<T>;
// ---- extensions.d.ts ----
import { z } from "zod";
import type { EmittedEvent, ProbeContext, WebhookParseContext } from "./integration.js";
import type { Signal } from "./signals.js";
import type { NotifyEvent, Ports } from "./port-types.js";
import type { AgentRuntime } from "./runtime.js";
export type GuardrailPoint = "beforeAgent" | "afterAgent" | "beforeStep" | "afterStep";
export interface GuardrailInput {
    point: GuardrailPoint;
    input: Record<string, unknown>;
}
export declare const GuardrailDecisionSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    decision: z.ZodLiteral<"allow">;
}, z.core.$strict>, z.ZodObject<{
    decision: z.ZodLiteral<"block">;
    reason: z.ZodString;
    needsHuman: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>, z.ZodObject<{
    decision: z.ZodLiteral<"modify">;
    input: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, z.core.$strict>, z.ZodObject<{
    decision: z.ZodLiteral<"retry">;
    reason: z.ZodString;
}, z.core.$strict>], "decision">;
export type GuardrailDecision = z.infer<typeof GuardrailDecisionSchema>;
export interface Guardrail {
    id: string;
    points: readonly GuardrailPoint[];
    evaluate(input: GuardrailInput): Promise<GuardrailDecision>;
}
export declare function defineGuardrail(def: Guardrail): Guardrail;
export interface Channel {
    id: string;
    send(message: NotifyEvent): Promise<void>;
    receive?(): AsyncIterable<Signal>;
}
export declare function defineChannel<C extends Channel>(channel: C): C;
export interface WatcherInput<O = unknown, C = unknown> {
    protocol: string;
    params: O;
    state: Record<string, unknown>;
    config: C;
    ports?: Ports;
    env: (name: string) => string | undefined;
    repoPath: string | undefined;
    quest: ProbeContext["quest"];
    now: number;
    eventKeys?: WebhookParseContext["eventKeys"];
}
export type WatcherRunInput<O = unknown, C = unknown> = {
    params: O;
    state: Record<string, unknown>;
} & Partial<Omit<WatcherInput<O, C>, "params" | "state">>;
export interface Watcher<O = unknown, C = unknown> {
    id: string;
    options: z.ZodType<O, unknown>;
    config?: z.ZodType<C, unknown>;
    emits?: readonly string[];
    every?: string;
    run(input: WatcherRunInput<O, C>): Promise<{
        events: EmittedEvent[];
        state: Record<string, unknown>;
    }>;
}
export declare function defineWatcher<O, C = unknown>(watcher: Watcher<O, C>): Watcher;
export interface RuntimeDefinition {
    id: string;
    runtime: AgentRuntime;
}
export declare function defineRuntime(runtime: RuntimeDefinition): RuntimeDefinition;
// ---- ignore-failure.d.ts ----
export declare function failureMessage(error: unknown): string;
export declare function ignoreFailure(task: Promise<unknown>, report: (message: string) => void): Promise<void>;
export declare function fallbackValue<T>(task: Promise<T>, value: T, report: (message: string) => void): Promise<T>;
// ---- index.d.ts ----
export * from "./plugin.js";
export * from "./ports.js";
export * from "./protocol.js";
export { runManagedCommand, runManagedCommandBytes, ManagedCommandError, ManagedOutputLimitError, type ManagedCommandBytes, type ManagedCommandOptions, type ManagedCommandResult, } from "./managed-command.js";
export { registerResource, releaseResource, resourceLedgerRoot } from "./resource-ledger.js";
// ---- integration.d.ts ----
import { z } from "zod";
import type { ActionDefinition, FactsApi } from "./action.js";
import type { StatusHint } from "./caps.js";
import type { ClientRepo } from "./client.js";
import type { Channel, Watcher } from "./extensions.js";
import type { Ports } from "./port-types.js";
export declare const API_VERSION = 1;
export interface EmittedEvent {
    name: string;
    payload: Record<string, unknown>;
    key?: string;
    keyLabel?: string;
}
export interface ProbeContext<O = unknown, C = unknown> {
    options: O;
    config: C;
    ports: Ports;
    env(name: string): string | undefined;
    repoPath: string | undefined;
    quest: {
        id: string;
        facts: FactsApi;
        hint(hint: StatusHint | null): void;
    } | undefined;
    now: number;
}
export interface WebhookRequest {
    headers: Record<string, string>;
    raw: string;
    secret: string | undefined;
}
export interface WebhookParseContext<C = unknown> {
    config: C;
    env(name: string): string | undefined;
    repos(): ClientRepo[];
    warn(message: string): void;
    eventKeys?(name: string, prefix: string, labels?: readonly string[]): string[];
}
export interface WebhookParse {
    deliveryId?: string;
    repoPath?: string;
    events: EmittedEvent[];
}
export interface WebhookParser {
    verify?(req: WebhookRequest): Promise<boolean>;
    parse(req: WebhookRequest & {
        body: unknown;
    }, ctx: WebhookParseContext): Promise<WebhookParse>;
}
export interface WebhookParserSpec<S extends z.ZodTypeAny> {
    config?: S;
    verify?(req: WebhookRequest): Promise<boolean>;
    parse(req: WebhookRequest & {
        body: unknown;
    }, ctx: WebhookParseContext<z.infer<S>>): Promise<WebhookParse>;
}
export declare function defineWebhookParser<S extends z.ZodTypeAny = z.ZodUnknown>(spec: WebhookParserSpec<S>): WebhookParser;
export interface Module {
    id: string;
    apiVersion: number;
    description?: string;
    configSchema?: z.ZodTypeAny;
    requiredEnv?: readonly string[];
    outputs?: readonly string[];
    actions?: readonly ActionDefinition[];
    watchers?: readonly Watcher[];
    events?: Record<string, z.ZodTypeAny>;
    webhooks?: Record<string, WebhookParser>;
    channels?: readonly Channel[];
}
// ---- local-secret.d.ts ----
export interface SecretVault {
    get(key: {
        service: string;
        name: string;
    }): Promise<string | null>;
    set(key: {
        service: string;
        name: string;
        value: string;
    }): Promise<void>;
}
export declare function cachedLocalSecret(location: {
    home: string;
    name: string;
    create?: () => string;
}, vault?: SecretVault | null): Promise<string>;
export declare function localSecret(location: {
    home: string;
    name: string;
    create?: () => string;
}, vault?: SecretVault | null): Promise<string>;
// ---- managed-command.d.ts ----
export interface ManagedCommandOptions {
    cwd?: string | undefined;
    env?: Record<string, string | undefined> | undefined;
    extendEnv?: boolean;
    input?: string | Uint8Array;
    reject?: boolean;
    stripFinalNewline?: boolean;
    maxOutputBytes?: number;
    timeoutMs?: number;
}
export interface ManagedCommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}
export interface ManagedCommandBytes {
    exitCode: number;
    stdout: Uint8Array;
    stderr: string;
}
export declare class ManagedCommandError extends Error {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
    constructor(result: ManagedCommandResult);
}
export declare class ManagedOutputLimitError extends Error {
    constructor();
}
export declare function runManagedCommand(command: string[], options?: ManagedCommandOptions): Promise<ManagedCommandResult>;
export declare function runManagedCommandBytes(command: string[], options?: ManagedCommandOptions): Promise<ManagedCommandBytes>;
// ---- managed-process.d.ts ----
import { type ProcessIdentity } from "./process-identity.js";
export interface ManagedProcessOptions {
    cwd?: string | undefined;
    env?: Record<string, string | undefined> | undefined;
    argv0?: string | undefined;
    root?: string | undefined;
    output?: "pipe" | "ignore";
    handoff?: boolean;
    logFile?: string;
    parent?: ProcessIdentity;
}
export interface ManagedProcess {
    pid: number;
    readonly commandIdentity: ProcessIdentity | undefined;
    readonly exitCode: number | null;
    stdin: Bun.FileSink;
    stdout: ReadableStream<Uint8Array>;
    stderr: ReadableStream<Uint8Array>;
    exited: Promise<number>;
    kill(): void;
    detach(): void;
}
export declare function spawnManaged(command: string[], options: ManagedProcessOptions): Promise<ManagedProcess>;
// ---- plugin.d.ts ----
export { z } from "zod";
export * from "./action.js";
export * from "./caps.js";
export * from "./channel-format.js";
export * from "./client.js";
export * from "./integration.js";
export * from "./questions.js";
export * from "./signals.js";
export { defineChannel, defineGuardrail, defineWatcher, defineRuntime, GuardrailDecisionSchema, type Guardrail, type GuardrailPoint, type GuardrailInput, type GuardrailDecision, type Channel, type Watcher, type WatcherInput, type WatcherRunInput, type RuntimeDefinition, } from "./extensions.js";
// ---- port-types.d.ts ----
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
    permissions: {
        workspace: "read" | "write";
        shell?: string[];
    };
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
export type TranscriptEntry = {
    kind: "prompt";
    ts: number;
    text: string;
    truncated: boolean;
} | {
    kind: "text";
    ts: number;
    text: string;
    truncated: boolean;
} | {
    kind: "reasoning";
    ts: number;
    text: string;
    truncated: boolean;
} | {
    kind: "tool";
    ts: number;
    name: string;
    summary: string;
    input: string;
    output: string;
    status: "completed" | "error" | "running";
    truncated: boolean;
} | {
    kind: "error";
    ts: number;
    text: string;
};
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
        options?: {
            value: string;
            label: string;
            description?: string | undefined;
        }[] | undefined;
    }[];
}
export interface RuntimeFormsPort {
    list(questId: string, sessionId: string): Promise<RuntimeForm[]>;
    reply(input: {
        questId: string;
        sessionId: string;
        formId: string;
        answer: Record<string, unknown>;
    }): Promise<void>;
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
// ---- ports.d.ts ----
export * from "./port-types.js";
export * from "./provider-auth.js";
export * from "./runtime.js";
export * from "./event-stream.js";
export * from "./ignore-failure.js";
export type { TranscriptPageInput, TranscriptPageMessage, TranscriptPage, TranscriptPageErrorCode, TranscriptPageResult, TranscriptPagesPort, } from "./transcript-pages.js";
// ---- process-identity.d.ts ----
export interface ProcessIdentity {
    pid: number;
    startId: string;
    groupId: number;
}
export type ProcessObservation = {
    status: "alive";
    identity: ProcessIdentity;
} | {
    status: "dead" | "unknown";
};
export interface ProcessProbeDeps {
    platform: string;
    signal(pid: number): void;
    read(path: string): string;
    query(pid: number): string;
}
export declare function probeProcess(pid: number, deps?: ProcessProbeDeps): ProcessObservation;
export declare function probeProcessGroup(groupId: number, signal?: (pid: number) => void): "present" | "empty" | "unknown";
// ---- process-ledger.d.ts ----
import type { ProcessIdentity } from "./process-identity.js";
export interface ProcessRecord {
    version: 1;
    id: string;
    createdAt: number;
    owner: ProcessIdentity;
    process: ProcessIdentity;
}
export interface ProcessLedger {
    root: string;
    register(owner: ProcessIdentity, child: ProcessIdentity): ProcessRecord;
    read(): ProcessRecord[];
    remove(entry: ProcessRecord): void;
}
export declare function publishProcessRecord(root: string, entry: ProcessRecord, write?: (fd: number, data: string) => void): void;
export declare function openProcessLedger(path: string, create?: boolean): ProcessLedger;
// ---- process-query.d.ts ----
interface QueryResult {
    exitCode: number;
    stdout: Uint8Array;
    exitedDueToTimeout?: boolean;
}
interface QueryOptions {
    stdin: "ignore";
    stdout: "pipe";
    stderr: "ignore";
    timeout: number;
    killSignal: "SIGKILL";
    maxBuffer: number;
    env: Record<string, string>;
}
type Execute = (command: string[], options: QueryOptions) => QueryResult;
export declare function queryProcess(pid: number, execute?: Execute): string;
type Probe = (command: string[], options: {
    stdin: "ignore";
    stdout: "ignore";
    stderr: "ignore";
    timeout: number;
    killSignal: "SIGKILL";
}) => {
    exitCode: number | null;
};
export declare function probeCommand(command: string[], timeoutMs: number, execute?: Probe): boolean;
export {};
// ---- process-reconcile.d.ts ----
import { type ProcessObservation } from "./process-identity.js";
export interface ReconcileOptions {
    dryRun?: boolean;
    now?: number;
    probe?: (pid: number) => ProcessObservation;
    groupProbe?: (groupId: number) => "present" | "empty" | "unknown";
    signal?: (group: number, signal: NodeJS.Signals) => void;
    sleep?: (ms: number) => Promise<void>;
}
export interface ReconcileAction {
    id: string;
    pid: number;
    result: "live-owner" | "grace" | "unknown" | "identity-changed" | "would-stop" | "stopped" | "removed" | "capped";
}
export interface ReconcileReport {
    dryRun: boolean;
    actions: ReconcileAction[];
    error?: string;
}
export declare function reconcileProcesses(root: string, options?: ReconcileOptions): Promise<ReconcileReport>;
// ---- process-settle.d.ts ----
import { probeProcessGroup } from "./process-identity.js";
interface SettleClock {
    now(): number;
    sleep(ms: number): Promise<unknown>;
}
export declare function settleProcessGroup(groupId: number, observe?: typeof probeProcessGroup, time?: SettleClock): Promise<void>;
export {};
// ---- process-supervisor.d.ts ----
import { type ProcessIdentity } from "./process-identity.js";
import { type ProcessRecord } from "./process-ledger.js";
import type { ProcessObservation } from "./process-identity.js";
export interface SupervisorDeps {
    pid: number;
    probe(pid: number): ProcessObservation;
    register(root: string, owner: ProcessIdentity, child: ProcessIdentity): ProcessRecord;
    send(message: object): Promise<boolean>;
    receive(): Promise<unknown>;
    launch(command: string[], options: {
        argv0: string | undefined;
        output: "pipe" | "ignore";
        parent: ProcessIdentity;
        logFile?: string | undefined;
    }): {
        pid?: number;
        exited: Promise<number>;
    };
    signal(group: number, kind: NodeJS.Signals): void;
    onSignal(stop: () => void): void;
    watch(check: () => void): () => void;
    escalate(kill: () => void): void;
}
export declare function inheritedEnvironment(): Record<string, string>;
export declare function processSupervisorMain(deps?: SupervisorDeps): Promise<number>;
export declare function processSupervisorArgv(): string[];
// ---- process-watch.d.ts ----
interface WatchClock {
    after(check: () => void, delay: number): () => void;
}
export declare function watchProcess(check: () => void, scheduler?: WatchClock): () => void;
export {};
// ---- protocol.d.ts ----
export * from "./script.js";
export * from "./signature.js";
// ---- provider-auth.d.ts ----
export interface ModelEntry {
    ref: string;
    provider: string;
    name: string;
    variants?: string[];
    prices?: {
        tier?: {
            type: "context";
            size: number;
        };
        input: number;
        output: number;
        cache: {
            read: number;
            write: number;
        };
    }[];
}
export interface ModelListing {
    available: ModelEntry[];
    errors: {
        provider: string;
        message: string;
    }[];
}
export interface LoginMethod {
    id: string;
    kind: "key" | "oauth" | "command" | "external" | "env";
    label: string;
    form?: LoginField[];
    command?: string[];
    names?: string[];
}
export type LoginValue = string | number | boolean | string[];
export type LoginAnswer = Record<string, LoginValue>;
export interface LoginField {
    key: string;
    type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
    title?: string;
    description?: string;
    required?: boolean;
    hidden?: boolean;
    when?: {
        key: string;
        op: "eq" | "neq";
        value: string | number | boolean;
    }[];
    default?: LoginValue;
    options?: {
        value: string;
        label: string;
        description?: string;
    }[];
    custom?: boolean;
    placeholder?: string;
    format?: "email" | "uri" | "date" | "date-time";
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    minimum?: number | "Infinity" | "-Infinity" | "NaN";
    maximum?: number | "Infinity" | "-Infinity" | "NaN";
    minItems?: number;
    maxItems?: number;
    url?: string;
}
export interface ProviderConnect {
    kind: "key" | "oauth" | "command" | "external";
    methodId: string;
    key?: string;
    answer?: LoginAnswer;
    label?: string;
    replaceProfile?: string;
}
export interface ProfileUsageWindow {
    name: string;
    usedPercent: number;
    resetsAt?: number;
    periodSeconds?: number;
    scope?: string;
}
export interface ProfileUsage {
    status: "available" | "exhausted" | "unavailable";
    windows: ProfileUsageWindow[];
    checkedAt: number;
    message?: string;
    unauthorized?: boolean;
    plan?: string;
    resetCredits?: number;
}
export interface ProviderProfile {
    id: string;
    provider: string;
    label: string;
    method: "key" | "oauth" | "external";
    active: boolean;
    needsAuth: boolean;
    usage: ProfileUsage;
}
export interface ProfileSettings {
    autoSwitch: boolean;
}
export interface ConnectionAttempt {
    kind: "oauth" | "command";
    attemptId: string;
    url?: string;
    instructions?: string;
    needsCode?: boolean;
    paste?: boolean;
}
export interface ProviderEntry {
    id: string;
    name: string;
    connected: boolean;
    methods: LoginMethod[];
}
export interface OauthAttempt {
    attemptId: string;
    url: string;
    instructions: string;
    needsCode: boolean;
}
export interface OauthStatus {
    status: "pending" | "complete" | "failed" | "expired";
    message?: string;
    url?: string;
}
export interface ProviderAuthPort {
    models(): Promise<ModelEntry[]>;
    listModels?(): Promise<ModelListing>;
    providers(): Promise<ProviderEntry[]>;
    connectKey(provider: string, key: string): Promise<void>;
    startOauth(provider: string, methodId: string): Promise<OauthAttempt>;
    oauthStatus(provider: string, attemptId: string): Promise<OauthStatus>;
    completeOauth(provider: string, attemptId: string, code?: string): Promise<void>;
    connect?(provider: string, input: ProviderConnect): Promise<ConnectionAttempt | null>;
    connectionStatus?(provider: string, attempt: ConnectionAttempt): Promise<OauthStatus>;
    cancelConnection?(provider: string, attempt: ConnectionAttempt): Promise<void>;
    profiles?(): Promise<ProviderProfile[]>;
    activateProfile?(provider: string, id: string): Promise<void>;
    renameProfile?(provider: string, id: string, label: string): Promise<void>;
    deleteProfile?(provider: string, id: string): Promise<void>;
    profileSettings?(): Promise<ProfileSettings>;
    setProfileSettings?(settings: ProfileSettings): Promise<ProfileSettings>;
}
// ---- questions.d.ts ----
export interface QuestionOption {
    key: string;
    label: string;
}
export interface Question {
    number: number;
    text: string;
    options: QuestionOption[];
    recommended: string | null;
}
export declare function parseQuestions(body: string): Question[];
export declare function expandAnswers(questions: Question[], input: string): string;
// ---- resource-ledger.d.ts ----
import { type ProcessIdentity, type ProcessObservation } from "./process-identity.js";
export interface ResourceRecord {
    version: 1;
    id: string;
    createdAt: number;
    owner: ProcessIdentity;
    path: string;
    kind: "tree" | "file" | "socket";
    target: {
        dev: number;
        ino: number;
        uid: number;
    };
    parent: {
        dev: number;
        ino: number;
        uid: number;
    };
    scope: string | null;
}
export interface ResourceAction {
    id: string;
    pid: number;
    result: "live-owner" | "grace" | "unknown" | "identity-changed" | "would-remove" | "removed" | "capped";
}
export interface ResourceReport {
    dryRun: boolean;
    actions: ResourceAction[];
    error?: string;
}
export declare function resourceLedgerRoot(home?: string): string;
export declare function registerResource(root: string, path: string, options: {
    kind: ResourceRecord["kind"];
    owner?: ProcessIdentity;
    scope?: string;
}): ResourceRecord;
export declare function releaseResource(root: string, entry: ResourceRecord): void;
export declare function reconcileResources(root: string, options?: {
    dryRun?: boolean;
    now?: number;
    probe?: (pid: number) => ProcessObservation;
}): ResourceReport;
// ---- runtime.d.ts ----
import type { AgentBinding, AgentFile } from "./port-types.js";
export interface RuntimeCapabilities {
    structuredOutput: boolean;
    tools: boolean;
    mcp: boolean;
    conversation: boolean;
    abort: boolean;
}
export type AgentEvent = {
    type: "text";
    text: string;
} | {
    type: "result";
    runId: string;
    sessionId: string;
    text: string;
    status: "completed" | "needs_input";
    messageId?: string;
} | {
    type: "tool_call";
    id: string;
    name: string;
    input: Record<string, unknown>;
} | {
    type: "tool_result";
    id: string;
    name: string;
    output: string;
    ok: boolean;
} | {
    type: "cost";
    usd: number;
    tokens: number;
} | {
    type: "needs_input";
    question: string;
} | {
    type: "error";
    message: string;
} | {
    type: "done";
    runId: string;
};
export interface AgentStartRequest {
    runId: string;
    questId: string;
    directory: string;
    agent: string;
    model: string;
    prompt: string;
    files?: AgentFile[];
    binding: AgentBinding;
    sessionId?: string;
    step?: string;
    outputSchema?: Record<string, unknown>;
    runtimeOptions?: Record<string, unknown>;
    onSession?: (sessionId: string) => void;
}
export interface AgentRuntime {
    readonly id: string;
    readonly capabilities: RuntimeCapabilities;
    start(req: AgentStartRequest): AsyncIterable<AgentEvent>;
    abort(runId: string): Promise<void>;
}
export declare const FULL_RUNTIME_CAPS: RuntimeCapabilities;
// ---- script.d.ts ----
export declare const SCRIPT_PROTOCOL = 2;
export declare const SCRIPT_OUTCOMES: readonly ["success", "fail", "revise", "wait", "retry", "halt"];
export type ScriptOutcome = (typeof SCRIPT_OUTCOMES)[number];
export declare const SCRIPT_KINDS: readonly ["step", "cron", "webhook", "notify", "watch", "guardrail", "route"];
export type ScriptKind = (typeof SCRIPT_KINDS)[number];
export type ScriptOutput = {
    kind: "silent";
} | {
    kind: "text";
    text: string;
} | {
    kind: "json";
    value: Record<string, unknown>;
} | {
    kind: "failed";
    detail: string;
    timedOut?: boolean;
    transient?: boolean;
};
export declare const BUILTIN_TARGETS: readonly string[];
// ---- secret-vault.d.ts ----
import type { SecretVault } from "./local-secret.js";
type VaultRead = (program: string, args: string[]) => Promise<{
    stdout: string;
}>;
export declare function secretVault(platform: string, runtime: SecretVault | undefined, read?: VaultRead): SecretVault | null;
export {};
// ---- signals.d.ts ----
import { z } from "zod";
export declare const DecideSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"decide">;
    choice: z.ZodString;
    note: z.ZodOptional<z.ZodString>;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const MessageSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"message">;
    text: z.ZodString;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const ResumeSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"resume">;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const StopSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"stop">;
    reason: z.ZodOptional<z.ZodString>;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const SignalSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"decide">;
    choice: z.ZodString;
    note: z.ZodOptional<z.ZodString>;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    kind: z.ZodLiteral<"message">;
    text: z.ZodString;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    kind: z.ZodLiteral<"resume">;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    kind: z.ZodLiteral<"stop">;
    reason: z.ZodOptional<z.ZodString>;
    quest: z.ZodOptional<z.ZodString>;
}, z.core.$strip>], "kind">;
export type DecideSignal = z.infer<typeof DecideSignalSchema>;
export type MessageSignal = z.infer<typeof MessageSignalSchema>;
export type ResumeSignal = z.infer<typeof ResumeSignalSchema>;
export type StopSignal = z.infer<typeof StopSignalSchema>;
export type Signal = z.infer<typeof SignalSchema>;
export type StepSignal = DecideSignal | MessageSignal;
export declare function isStepSignal(signal: Signal): signal is StepSignal;
export declare function questOf(signal: Signal): string | undefined;
// ---- signature.d.ts ----
export declare const WEBHOOK_SIGNATURES: readonly ["github", "gitlab", "generic", "none"];
export type WebhookSignature = (typeof WEBHOOK_SIGNATURES)[number];
export interface SignatureCheck {
    scheme: WebhookSignature;
    secret: string | undefined;
    raw: string;
    headers: Record<string, string>;
    header?: string;
    prefix?: string;
}
export declare function hmacSha256(secret: string, raw: string): string;
export declare function verifySignature(check: SignatureCheck): boolean;
// ---- transcript-pages.d.ts ----
export interface TranscriptPageInput {
    questId: string;
    sessionId: string;
    limit: number;
    maxBytes: number;
    cursor?: string | undefined;
    signal: AbortSignal;
}
export interface TranscriptPageMessage {
    id: string;
    type: string;
    created: number;
    text: string;
    truncated: boolean;
}
export interface TranscriptPage {
    sessionId: string;
    messages: TranscriptPageMessage[];
    nextCursor: string | null;
    truncated: boolean;
    completeness: "complete" | "more";
    consistency: "live";
    upstreamStorageBound: "unknown";
    upstreamBounded: "contract-only";
    clientVersion: string;
    serverVersionPolicy: string;
    serverCompatibility: "unverified";
    privacy: "text-only-redacted";
}
export type TranscriptPageErrorCode = "transcript_page_unsupported" | "transcript_page_invalid_cursor" | "transcript_page_too_large" | "transcript_page_cancelled" | "transcript_page_upstream_error";
export type TranscriptPageResult = {
    ok: true;
    page: TranscriptPage;
} | {
    ok: false;
    code: TranscriptPageErrorCode;
    error: string;
    actionNeeded?: string;
};
export interface TranscriptPagesPort {
    transcriptPage(input: TranscriptPageInput): Promise<TranscriptPageResult>;
}
