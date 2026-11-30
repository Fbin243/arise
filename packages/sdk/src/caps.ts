import type { BusEvent, EmitOptions } from "./client.js";
import type { NotifyEvent, ShellCommand, ShellResult } from "./port-types.js";
import type { ScriptKind, ScriptOutput, ScriptProtocol } from "./script.js";

export interface Capability<I> {
  readonly id: string;
  readonly impl?: I;
}

export function defineCapability<I>(id: string): Capability<I> {
  return { id };
}

export type Lane = "needs_you" | "working" | "waiting" | "ready" | "cleared";

export interface StatusHint {
  status: string;
  lane: Lane;
}

export interface AgentInfo {
  id: string;
  name?: string;
  model: string;
  permissions: { workspace: "read" | "write" };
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
  protocol?: ScriptProtocol;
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

export const caps = {
  agents: defineCapability<AgentsCap>("agents"),
  events: defineCapability<EventsCap>("events"),
  human: defineCapability<HumanCap>("human"),
  channels: defineCapability<ChannelsCap>("channels"),
  scripts: defineCapability<ScriptsCap>("scripts"),
  repo: defineCapability<RepoCap>("repo"),
  shell: defineCapability<ShellCap>("shell"),
  pipelines: defineCapability<PipelinesCap>("pipelines"),
  facts: defineCapability<FactsCap>("facts"),
  env: defineCapability<EnvCap>("env"),
};
