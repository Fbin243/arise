import type { ChatFile, ChatMarks, ChatMessageRow, ChatRow } from "@arise/core";
import type { AgentRuntime } from "@arise/sdk/ports";
import { startChatTurn } from "./chat-turn.js";
import type { QuestService } from "./quest-service.js";
import type { ChatActivity } from "./chat-activity.js";
import { ChatFiles, type ChatUpload } from "./chat-files.js";

export const DEFAULT_CHAT_AGENT = "arise";
const TITLE_CHARS = 80;
const INTERRUPTED = "Interrupted.";

export type ChatStatus = "working" | "idle" | "closed";

export interface ChatView {
  id: string;
  agent: string;
  title: string;
  questId: string | null;
  project?: string | null;
  origin: string;
  status: ChatStatus;
  sessionId: string | null;
  queued: number;
  costUsd: number;
  preview: string | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  pinnedAt?: number | null;
  doneAt?: number | null;
  activity?: ChatActivity | null;
}

export interface NewChatInput {
  agent?: string | undefined;
  text?: string | undefined;
  title?: string | undefined;
  questId?: string | undefined;
  origin?: string | undefined;
  files?: ChatUpload[] | undefined;
}

interface Queued {
  text: string;
  files: ChatFile[];
}

interface Live {
  activity?: ChatActivity;
  queue: Queued[];
  running: boolean;
  interrupted: boolean;
  drained: Promise<void>;
  current?: { runtime: AgentRuntime; chat: string } | undefined;
}

function titleOf(input: NewChatInput, agent: string): string {
  const named = (input.files ?? []).map((file) => file.name).join(", ");
  const text = (input.title ?? (input.text?.trim() || named)).trim().replace(/\s+/g, " ");
  if (text === "") return `Chat with ${agent}`;
  return text.length > TITLE_CHARS ? `${text.slice(0, TITLE_CHARS - 1)}…` : text;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class ChatService {
  private readonly live = new Map<string, Live>();
  readonly files = new ChatFiles(() => this.engine.home);

  constructor(private readonly engine: QuestService) {}

  create(input: NewChatInput): ChatView {
    const named = input.agent?.trim() ?? "";
    const agent = named === "" ? DEFAULT_CHAT_AGENT : named;
    if (input.questId !== undefined && this.engine.store.quests.get(input.questId) === undefined) {
      throw new Error(`unknown quest ${input.questId}`);
    }
    const chat = this.engine.store.chats.create({
      id: crypto.randomUUID(),
      agent,
      title: titleOf(input, agent),
      questId: input.questId,
      origin: input.origin,
    });
    const text = input.text?.trim() ?? "";
    const files = input.files ?? [];
    if (text === "" && files.length === 0) return this.view(chat.id);
    try {
      return this.send(chat.id, text, files);
    } catch (error) {
      this.files.remove(chat.id);
      this.engine.store.chats.remove(chat.id);
      throw error;
    }
  }

  list(questId?: string): ChatView[] {
    return this.engine.store.chats.list({ questId }).map((chat) => this.viewOf(chat));
  }

  get(id: string): ChatView | undefined {
    const chat = this.engine.store.chats.get(id);
    return chat === undefined ? undefined : this.viewOf(chat);
  }

  view(id: string): ChatView {
    return this.viewOf(this.engine.store.chats.must(id));
  }

  messages(id: string, before?: number, limit = 100): ChatMessageRow[] {
    this.engine.store.chats.must(id);
    return this.engine.store.chats.messages(id, limit, before);
  }

  send(id: string, text: string, uploads: ChatUpload[] = []): ChatView {
    const chat = this.engine.store.chats.must(id);
    const body = text.trim();
    if (body === "" && uploads.length === 0) throw new Error("message text is required");
    const files = this.files.save(id, uploads);
    if (chat.closedAt !== null) this.engine.store.chats.reopen(id);
    if (chat.doneAt !== null) this.engine.store.chats.mark(id, { done: false });
    this.engine.store.chats.addMessage(id, { role: "user", text: body, files });
    this.enqueue(id, { text: body, files });
    return this.view(id);
  }

  mark(id: string, marks: ChatMarks): ChatView | undefined {
    return this.engine.store.chats.mark(id, marks) ? this.view(id) : undefined;
  }

  async interrupt(id: string): Promise<ChatView> {
    this.engine.store.chats.must(id);
    const live = this.live.get(id);
    if (live?.running === true) {
      live.interrupted = true;
      await this.abort(id, live);
    }
    return this.view(id);
  }

  async stop(id: string): Promise<ChatView> {
    this.engine.store.chats.must(id);
    const live = this.live.get(id);
    if (live !== undefined) {
      live.queue.length = 0;
      if (live.running) {
        live.interrupted = true;
        await this.abort(id, live);
      }
    }
    this.engine.store.chats.close(id);
    return this.view(id);
  }

  async remove(id: string): Promise<boolean> {
    if (this.engine.store.chats.get(id) === undefined) return false;
    await this.stop(id);
    this.live.delete(id);
    this.files.remove(id);
    return this.engine.store.chats.remove(id);
  }

  resume(): number {
    let resumed = 0;
    for (const chat of this.engine.store.chats.open()) {
      const last = this.engine.store.chats.last(chat.id);
      if (last?.role !== "user" || this.live.has(chat.id)) continue;
      this.enqueue(chat.id, { text: last.text, files: last.files });
      resumed++;
    }
    return resumed;
  }

  async idle(): Promise<void> {
    await Promise.all([...this.live.values()].map((l) => l.drained));
  }

  private viewOf(chat: ChatRow): ChatView {
    const live = this.live.get(chat.id);
    const busy = live !== undefined && (live.running || live.queue.length > 0);
    const last = this.engine.store.chats.last(chat.id);
    return {
      id: chat.id,
      agent: chat.agent,
      title: chat.title,
      questId: chat.questId,
      project: this.projectOf(chat.questId),
      origin: chat.origin,
      status: this.statusOf(chat, busy),
      sessionId: chat.sessionId,
      queued: live?.queue.length ?? 0,
      costUsd: this.engine.store.chats.cost(chat.id),
      preview: last === undefined ? null : (last.text || last.files.map((file) => file.name).join(", ")).slice(0, 200),
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      closedAt: chat.closedAt,
      pinnedAt: chat.pinnedAt,
      doneAt: chat.doneAt,
      activity: live?.activity === undefined ? null : { ...live.activity },
    };
  }

  private projectOf(questId: string | null): string | null {
    const repoId = questId === null ? null : (this.engine.store.quests.get(questId)?.repo_id ?? null);
    return repoId === null ? null : (this.engine.store.repos.get(repoId)?.name ?? null);
  }

  private statusOf(chat: ChatRow, busy: boolean): ChatStatus {
    if (busy) return "working";
    return chat.closedAt === null ? "idle" : "closed";
  }

  private enqueue(id: string, item: Queued): void {
    const live = this.live.get(id) ?? { queue: [], running: false, interrupted: false, drained: Promise.resolve() };
    this.live.set(id, live);
    live.queue.push(item);
    if (!live.running) live.drained = this.drain(id, live).catch((error: unknown) => this.fail(id, error));
  }

  private async drain(id: string, live: Live): Promise<void> {
    live.running = true;
    try {
      for (let item = live.queue.shift(); item !== undefined; item = live.queue.shift()) {
        await this.turn(id, live, item);
      }
    } finally {
      live.running = false;
      live.current = undefined;
    }
  }

  private async turn(id: string, live: Live, item: Queued): Promise<void> {
    live.interrupted = false;
    const chat = this.engine.store.chats.get(id);
    if (chat === undefined) return;
    live.activity = { step: "Starting", startedAt: Date.now(), finishedAt: null };
    try {
      const request = { text: this.files.prompt(id, item.text, item.files), files: this.files.agentFiles(id, item.files) };
      const turn = startChatTurn(this.engine, chat, request, (step) => {
        if (live.activity) live.activity.step = step;
      });
      live.current = { runtime: turn.runtime, chat: id };
      const res = await turn.done;
      const reply = res.text.trim() === "" && live.interrupted ? INTERRUPTED : res.text;
      this.engine.store.chats.addMessage(id, { role: "agent", text: reply, costUsd: res.costUsd, tokens: res.tokens });
    } catch (error) {
      if (this.engine.store.chats.get(id) === undefined) return;
      this.engine.store.chats.addMessage(
        id,
        live.interrupted ? { role: "system", text: INTERRUPTED } : { role: "error", text: message(error) },
      );
    } finally {
      if (live.activity) live.activity.finishedAt = Date.now();
    }
  }

  private async abort(id: string, live: Live): Promise<void> {
    const session = this.engine.store.chats.get(id)?.sessionId;
    if (live.current === undefined || session === null || session === undefined) return;
    await live.current.runtime.abort(session);
  }

  private fail(id: string, error: unknown): void {
    if (this.engine.store.chats.get(id) === undefined) return;
    this.engine.store.chats.addMessage(id, { role: "error", text: message(error) });
  }
}
