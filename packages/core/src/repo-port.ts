import type { AgentRunResult, Ports } from "@arise/sdk/ports";

export interface OpenWorkdir {
  questId: string;
  slug: string | null;
  repoPath: string;
  base: string;
}

export interface OpenedWorkdir {
  dir: string;
  ref: string;
}

export interface RepoResult {
  ok: boolean;
  reason?: string;
}

export interface UpdateInput {
  dir: string;
  base: string;
}

export interface PublishInput {
  dir: string;
  ref: string;
  base: string;
}

export interface RepoDir {
  dir: string;
  ref: string | null;
  head: string;
}

export interface AgentCall {
  questId: string;
  stepId: string;
  agent: string;
  write: boolean;
  dir: string;
  checkpoint: string | undefined;
}

export interface AgentLink {
  id: string;
  around?(call: AgentCall, run: () => Promise<AgentRunResult>): Promise<AgentRunResult>;
  after?(call: AgentCall): Promise<void>;
}

export interface RepoPort {
  open(input: OpenWorkdir): Promise<OpenedWorkdir>;
  save(dir: string, message: string): Promise<boolean>;
  diff(dir: string, base: string): Promise<string>;
  update(input: UpdateInput): Promise<RepoResult>;
  publish(input: PublishInput): Promise<RepoResult>;
  headSha(dir: string): Promise<string>;
  ahead(dir: string, base: string): Promise<number>;
  release(dir: string): Promise<{ removed: boolean; reason?: string }>;
  workdirs(repoPath: string): Promise<RepoDir[]>;
  dirty(dir: string): Promise<boolean>;
  vars(ref: string | null): Record<string, string>;
  links: readonly AgentLink[];
}

export interface WorkdirPort {
  ensure(dir: string): Promise<void>;
  remove(dir: string): Promise<void>;
}

export interface EnginePorts extends Ports {
  repo: RepoPort;
  workdir: WorkdirPort;
}
