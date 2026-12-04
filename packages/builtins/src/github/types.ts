export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
}

export type CheckState = "pending" | "success" | "failure";

export interface CheckInfo {
  name: string;
  state: CheckState;
  detail?: string;
  id?: number;
  completedAt?: string | null;
}

export interface PrSnapshot {
  number: number;
  url: string;
  draft: boolean;
  ciState: CheckState | "none";
  checks: CheckInfo[];
  changesRequested: boolean;
  conflict: boolean;
  approved: boolean;
  reviewPending: boolean;
  headSha: string;
  merged: boolean;
  files: ChangedFile[];
}

export interface GithubSlug {
  owner: string;
  repo: string;
}

export interface GithubClient {
  slugOf(repoPath: string): Promise<GithubSlug>;
  openPr(a: { repoPath: string; branch: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>;
  getPr(repoPath: string, number: number): Promise<PrSnapshot>;
  merge(repoPath: string, number: number): Promise<void>;
  setCheck(
    repoPath: string,
    check: { sha: string; name: string; state: "success" | "failure" | "pending"; summary: string },
  ): Promise<void>;
  openRevertPr(repoPath: string, number: number, reason: string): Promise<{ number: number; url: string }>;
  ensureWebhook(repoPath: string, publicUrl: string, secret: string): Promise<void>;
  uploadEvidence(repoPath: string, prefix: string, images: { name: string; path: string }[]): Promise<string[]>;
}

export type ClientFactory = (env: (name: string) => string | undefined) => GithubClient;
