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
  switchWorktree(prefix: string, target: string, confirm: boolean): Promise<{ text: string; needsConfirm: boolean }>;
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
