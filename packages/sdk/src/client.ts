import type { ActivityLine, NotifyEvent } from "./port-types.js";
import type { ProviderAuthPort } from "./provider-auth.js";

export type ControlAction = "approve" | "reject" | "stop" | "accept" | "retry";
export type SayKind = "answer" | "feedback" | "steer" | "reply";

export interface QuestOptions {
  repo?: string;
  pipeline?: string;
  facts?: Record<string, unknown>;
  labels?: Record<string, string>;
  parent?: string;
}

export interface ClientControl {
  quest(prompt: string, opts: QuestOptions): Promise<string>;
  status(): Promise<string>;
  show(prefix: string): Promise<string>;
  logs(prefix: string): Promise<string>;
  repos(): Promise<string>;
  act(action: ControlAction, prefix: string): Promise<string>;
  say(kind: SayKind, prefix: string, text: string): Promise<string>;
  workdirs(prefix: string): Promise<string>;
  switchWorkdir(prefix: string, target: string, confirm: boolean): Promise<{ text: string; needsConfirm: boolean }>;
  stopAll(): Promise<string>;
  resume(): Promise<string>;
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

export interface AriseClient extends ClientControl {
  locale: string;
  providers: ProviderAuthPort;
  log: ClientLogger;
  env(name: string): string | undefined;
  timeline(questId: string): string;
  onQuestChange(listener: (questIds: string[]) => void): () => void;
  working(questId: string): boolean;
  workingQuests(): string[];
  activity(questId: string, limit: number): ActivityLine[];
  onActivity(listener: (line: ActivityLine) => void): () => void;
  repoList(): ClientRepo[];
  questList(): ClientQuest[];
  emit(name: string, payload: Record<string, unknown>, opts?: EmitOptions): boolean;
  onEvent(name: string, listener: (event: BusEvent) => void): () => void;
  notify(e: NotifyEvent): Promise<void>;
  questEvent(questId: string, kind: string, detail: string): void;
  onRepoAdded(listener: (repo: ClientRepo) => void): () => void;
  publicUrl(): string | undefined;
  onPublicUrl(listener: (url: string) => void): () => void;
}
