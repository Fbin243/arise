// ---- accounts.d.ts ----
export interface ModelEntry {
    ref: string;
    provider: string;
    name: string;
}
export interface LoginMethod {
    id: string;
    kind: "key" | "oauth";
    label: string;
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
}
export interface AccountsPort {
    models(): Promise<ModelEntry[]>;
    providers(): Promise<ProviderEntry[]>;
    connectKey(provider: string, key: string): Promise<void>;
    startOauth(provider: string, methodId: string): Promise<OauthAttempt>;
    oauthStatus(provider: string, attemptId: string): Promise<OauthStatus>;
    completeOauth(provider: string, attemptId: string, code?: string): Promise<void>;
}
export type AccountsHost = AccountsPort;
// ---- host.d.ts ----
import type { AccountsHost } from "./accounts.js";
import type { ActivityLine, NotifyEvent } from "./ports.js";
export type ControlAction = "approve" | "reject" | "stop" | "accept" | "retry";
export type SayKind = "answer" | "feedback" | "steer" | "reply";
export interface QuestOptions {
    repo?: string;
    pipeline?: string;
    facts?: Record<string, unknown>;
    parent?: string;
}
export interface HostControl {
    quest(prompt: string, opts: QuestOptions): Promise<string>;
    status(): Promise<string>;
    show(prefix: string): Promise<string>;
    logs(prefix: string): Promise<string>;
    repos(): Promise<string>;
    act(action: ControlAction, prefix: string): Promise<string>;
    say(kind: SayKind, prefix: string, text: string): Promise<string>;
    worktrees(prefix: string): Promise<string>;
    switchWorktree(prefix: string, target: string, confirm: boolean): Promise<{
        text: string;
        needsConfirm: boolean;
    }>;
    stopAll(): Promise<string>;
    resume(): Promise<string>;
}
export interface IntegrationLogger {
    info(message: string): void;
    warn(message: string): void;
}
export interface HostRepo {
    id: string;
    path: string;
    name: string;
}
export interface HostQuest {
    id: string;
    repoId: string | null;
    completed: boolean;
    terminated: boolean;
    updatedAt: number;
    facts: Record<string, unknown>;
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
export interface Host extends HostControl {
    locale: string;
    accounts: AccountsHost;
    log: IntegrationLogger;
    env(name: string): string | undefined;
    timeline(questId: string): string;
    onQuestChange(listener: (questIds: string[]) => void): () => void;
    working(questId: string): boolean;
    workingQuests(): string[];
    activity(questId: string, limit: number): ActivityLine[];
    onActivity(listener: (line: ActivityLine) => void): () => void;
    repoList(): HostRepo[];
    questList(): HostQuest[];
    emit(name: string, payload: Record<string, unknown>, opts?: EmitOptions): boolean;
    onEvent(name: string, listener: (event: BusEvent) => void): () => void;
    notify(e: NotifyEvent): Promise<void>;
    questEvent(questId: string, kind: string, detail: string): void;
    onRepoAdded(listener: (repo: HostRepo) => void): () => void;
    publicUrl(): string | undefined;
    onPublicUrl(listener: (url: string) => void): () => void;
}
// ---- index.d.ts ----
export { z } from "zod";
export * from "./accounts.js";
export * from "./integration.js";
export * from "./host.js";
export * from "./ports.js";
export * from "./questions.js";
export * from "./script.js";
export * from "./signals.js";
export * from "./signature.js";
export * from "./notify-format.js";
export * from "./worktrees.js";
// ---- integration.d.ts ----
import type { z } from "zod";
import type { BusEvent, EmitOptions, HostRepo, Host } from "./host.js";
import type { NotifierPort, NotifyEvent, Ports } from "./ports.js";
import type { StepSignal } from "./signals.js";
export declare const API_VERSION = 1;
export type OutcomeKind = "success" | "fail" | "revise" | "wait" | "halt" | "timeout" | "retry" | "pause";
export interface StepOutcome {
    kind: OutcomeKind;
    detail: string;
}
export declare const outcome: (kind: OutcomeKind, detail?: string) => StepOutcome;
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
    limits: {
        maxFixLoops: number;
    };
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
export interface SignalResult {
    handled: boolean;
    error?: string;
    status?: "success" | "revise";
    detail?: string;
    rerun?: boolean;
    event?: {
        kind: string;
        detail: string;
    };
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
export declare function defineStep<O, C = unknown>(spec: StepSpec<O, C>): StepDefinition<C>;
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
    quest: {
        id: string;
        facts: FactsApi;
        hint(hint: StatusHint | null): void;
    } | undefined;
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
export declare function defineProbe<O, C = unknown>(spec: ProbeSpec<O, C>): ProbeDefinition<C>;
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
    parse(req: WebhookRequest & {
        payload: unknown;
    }, ctx: WebhookParseContext<C>): Promise<WebhookParse>;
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
export declare function defineIntegration<C = unknown>(def: IntegrationDefinition<C>): Integration;
export type { BusEvent };
// ---- notify-format.d.ts ----
import type { NotifyEvent } from "./ports.js";
export declare function notifyLabel(e: Pick<NotifyEvent, "kind" | "title">, locale: string): string;
export declare function formatMessage(e: NotifyEvent, locale: string): string;
// ---- ports.d.ts ----
import type { ScriptPort } from "./script.js";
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
    onSession?: (sessionId: string) => void;
    fallback?: boolean;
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
    rebase(dir: string, base: string): Promise<{
        ok: boolean;
        conflict: boolean;
    }>;
    push(dir: string, branch: string): Promise<void>;
    headSha(dir: string): Promise<string>;
    commitsAhead(dir: string, base: string): Promise<number>;
    remove(dir: string): Promise<{
        removed: boolean;
        reason?: string;
    }>;
}
export interface ShellCommand {
    name: string;
    run: string;
    serial: boolean;
}
export interface ShellResult {
    ok: boolean;
    summary: string;
    results: {
        name: string;
        ok: boolean;
    }[];
}
export interface ShellPort {
    run(dir: string, commands: ShellCommand[]): Promise<ShellResult>;
}
export declare const NOTIFY_KINDS: readonly ["needs_human", "cleared", "failed", "info", "question", "review"];
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export interface NotifyEvent {
    questId: string;
    kind: NotifyKind;
    title?: string;
    text: string;
    actions?: ("approve" | "reject" | "stop" | "accept" | "retry")[];
}
export interface NotifierPort {
    notify(e: NotifyEvent): Promise<void>;
}
export interface Ports {
    script: ScriptPort;
    runtime: RuntimePort;
    workspace: WorkspacePort;
    shell: ShellPort;
    notifier: NotifierPort;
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
// ---- script.d.ts ----
export declare const SCRIPT_PROTOCOL = 1;
export declare const SCRIPT_KINDS: readonly ["step", "cron", "webhook", "notify", "watch"];
export type ScriptKind = (typeof SCRIPT_KINDS)[number];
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
export declare const BUILTIN_TARGETS: readonly string[];
// ---- signals.d.ts ----
import { z } from "zod";
export declare const DecideSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"decide">;
    choice: z.ZodString;
    note: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    kind: "decide";
    choice: string;
    note?: string | undefined;
}, {
    kind: "decide";
    choice: string;
    note?: string | undefined;
}>;
export declare const MessageSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"message">;
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    kind: "message";
    text: string;
}, {
    kind: "message";
    text: string;
}>;
export declare const ResumeSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"resume">;
}, "strip", z.ZodTypeAny, {
    kind: "resume";
}, {
    kind: "resume";
}>;
export declare const StopSignalSchema: z.ZodObject<{
    kind: z.ZodLiteral<"stop">;
    reason: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    kind: "stop";
    reason?: string | undefined;
}, {
    kind: "stop";
    reason?: string | undefined;
}>;
export declare const SignalSchema: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    kind: z.ZodLiteral<"decide">;
    choice: z.ZodString;
    note: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    kind: "decide";
    choice: string;
    note?: string | undefined;
}, {
    kind: "decide";
    choice: string;
    note?: string | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"message">;
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    kind: "message";
    text: string;
}, {
    kind: "message";
    text: string;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"resume">;
}, "strip", z.ZodTypeAny, {
    kind: "resume";
}, {
    kind: "resume";
}>, z.ZodObject<{
    kind: z.ZodLiteral<"stop">;
    reason: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    kind: "stop";
    reason?: string | undefined;
}, {
    kind: "stop";
    reason?: string | undefined;
}>]>;
export type DecideSignal = z.infer<typeof DecideSignalSchema>;
export type MessageSignal = z.infer<typeof MessageSignalSchema>;
export type ResumeSignal = z.infer<typeof ResumeSignalSchema>;
export type StopSignal = z.infer<typeof StopSignalSchema>;
export type Signal = z.infer<typeof SignalSchema>;
export type StepSignal = DecideSignal | MessageSignal;
export declare function isStepSignal(signal: Signal): signal is StepSignal;
// ---- signals.test.d.ts ----
export {};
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
// ---- worktrees.d.ts ----
export interface WorktreeListItem {
    dir: string;
    branch: string | null;
    head: string;
    current: boolean;
    usedBy: string | null;
}
export interface ParsedWorktreeLine {
    index: number;
    current: boolean;
    name: string;
    branch: string;
    usedBy: string | null;
}
export declare function formatWorktreeList(items: WorktreeListItem[]): string;
export declare function parseWorktreeList(text: string): ParsedWorktreeLine[];
