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
