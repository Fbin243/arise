import type { AccountsHost } from "./accounts.js";
import type { StepKind } from "./engine/context.js";
import type { WatcherKind } from "./engine/watchers.js";
import type { ActivityLine, NotifierPort } from "./ports.js";

export type PlanModeFlag = "grill" | "direct";
export type ControlAction = "approve" | "reject" | "stop" | "accept" | "retry";
export type SayKind = "answer" | "feedback" | "steer" | "reply";

export interface HostControl {
  quest(prompt: string, opts: { repo?: string; planMode?: PlanModeFlag }): Promise<string>;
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

export interface PluginLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface KindHost {
  registerStep(kind: StepKind): void;
  registerWatcher(kind: WatcherKind): void;
}

export interface AriseHost extends HostControl {
  kinds: KindHost;
  locale: string;
  accounts: AccountsHost;
  env(name: string): string | undefined;
  log: PluginLogger;
  timeline(questId: string): string;
  onQuestChange(listener: (questIds: string[]) => void): () => void;
  working(questId: string): boolean;
  workingQuests(): string[];
  activity(questId: string, limit: number): ActivityLine[];
  onActivity(listener: (line: ActivityLine) => void): () => void;
}

export interface PluginHandle {
  notifier?: NotifierPort;
  stop(): Promise<void>;
}

export interface Plugin {
  name: string;
  requiredEnv: readonly string[];
  start(host: AriseHost): Promise<PluginHandle>;
}
