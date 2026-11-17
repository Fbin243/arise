export interface PrView {
  number: number;
  url: string;
  ci_state: string;
  approved: number;
  changes_requested: number;
  conflict: number;
}

export interface Quest {
  id: string;
  repoId: string;
  title: string;
  branch: string | null;
  slug: string | null;
  stage: string;
  activity: string;
  status: string;
  lane: Lane;
  needsHumanReason: string | null;
  planState: string;
  planText: string | null;
  pendingQuestions: string | null;
  questions: PlanQuestion[];
  questionRounds: number;
  revisionRounds: number;
  fixLoops: number;
  costUsd: number;
  pr: PrView | null;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
}

export type Lane = "needs_you" | "working" | "in_review" | "ready_to_merge" | "cleared";

export interface PlanQuestion {
  number: number;
  text: string;
  options: { key: string; label: string }[];
  recommended: string | null;
}

export interface QuestDetail extends Quest {
  prompt: string;
  worktree: string | null;
  sessionId: string | null;
  events: { id: string; kind: string; detail: string; ts: number }[];
  costs: { agent: string; usd: number; tokens: number; runs: number }[];
  verify: { ok: number; summary: string; created_at: number }[];
}

export interface Repo {
  id: string;
  path: string;
  name: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export interface ModelsView {
  settings: { agent: string; role: string; model: string; overridden: boolean }[];
  available: { ref: string; provider: string; name: string }[];
}

export interface Provider {
  id: string;
  name: string;
  connected: boolean;
  methods: { id: string; kind: string; label: string }[];
}

export interface OauthAttempt {
  attemptId: string;
  url: string;
  instructions: string;
  needsCode: boolean;
}

export type TranscriptEntry =
  | { kind: "prompt"; ts: number; text: string; truncated: boolean }
  | { kind: "text"; ts: number; text: string; truncated: boolean }
  | { kind: "reasoning"; ts: number; text: string; truncated: boolean }
  | {
      kind: "tool";
      ts: number;
      name: string;
      summary: string;
      input: string;
      output: string;
      status: "completed" | "error" | "running";
      truncated: boolean;
    }
  | { kind: "error"; ts: number; text: string };

export interface TranscriptSession {
  sessionId: string;
  agent: string;
  title: string;
  created: number;
  cost: number;
  entries: TranscriptEntry[];
}

export const api = {
  transcript: (id: string) => call<{ sessions: TranscriptSession[] }>("GET", `/quests/${id}/transcript`),
  models: () => call<ModelsView>("GET", "/models"),
  setModel: (agent: string, model: string) => call<{ message: string }>("POST", "/models", { agent, model }),
  resetModels: () => call<{ message: string }>("POST", "/models/reset"),
  providers: () => call<Provider[]>("GET", "/providers"),
  connectKey: (id: string, key: string) => call("POST", `/providers/${id}/key`, { key }),
  startOauth: (id: string, methodId: string) => call<OauthAttempt>("POST", `/providers/${id}/oauth`, { methodId }),
  oauthStatus: (id: string, attempt: string) => call<{ status: string; message?: string }>("GET", `/providers/${id}/oauth/${attempt}`),
  completeOauth: (id: string, attempt: string, code: string) => call("POST", `/providers/${id}/oauth/${attempt}/complete`, { code }),
  quests: () => call<Quest[]>("GET", "/quests"),
  quest: (id: string) => call<QuestDetail>("GET", `/quests/${id}`),
  repos: () => call<Repo[]>("GET", "/repos"),
  health: () => call<{ ok: boolean; stop: boolean }>("GET", "/health"),
  start: (repo: string, prompt: string, planMode: string) => call<{ id: string }>("POST", "/quests", { repo, prompt, planMode }),
  answer: (id: string, text: string) => call("POST", `/quests/${id}/answer`, { text }),
  feedback: (id: string, text: string) => call("POST", `/quests/${id}/feedback`, { text }),
  act: (id: string, action: "approve" | "reject" | "stop" | "retry") => call("POST", `/quests/${id}/${action}`),
  resumeQuest: (id: string, text: string) => call("POST", `/quests/${id}/resume`, { text }),
  steer: (id: string, text: string) => call("POST", `/quests/${id}/steer`, { text }),
  stopAll: () => call("POST", "/stop"),
  resume: () => call("POST", "/resume"),
};
