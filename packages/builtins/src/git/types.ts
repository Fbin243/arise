import type { AgentRunResult } from "@arise/sdk";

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

export interface RepoResult {
  ok: boolean;
  reason?: string;
}

export interface RepoDir {
  dir: string;
  ref: string | null;
  head: string;
}

export interface GitRepo {
  open(input: { questId: string; slug: string | null; repoPath: string; base: string }): Promise<{ dir: string; ref: string }>;
  save(dir: string, message: string): Promise<boolean>;
  diff(dir: string, base: string): Promise<string>;
  update(input: { dir: string; base: string }): Promise<RepoResult>;
  publish(input: { dir: string; ref: string; base: string }): Promise<RepoResult>;
  headSha(dir: string): Promise<string>;
  ahead(dir: string, base: string): Promise<number>;
  release(dir: string): Promise<{ removed: boolean; reason?: string }>;
  workdirs(repoPath: string): Promise<RepoDir[]>;
  dirty(dir: string): Promise<boolean>;
  vars(ref: string | null): Record<string, string>;
  links: readonly AgentLink[];
}
