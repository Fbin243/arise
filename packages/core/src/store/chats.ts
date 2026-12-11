import type { Db } from "./db.js";

export type ChatRole = "user" | "agent" | "error" | "system";

export interface ChatRow {
  id: string;
  agent: string;
  title: string;
  runtime: string | null;
  sessionId: string | null;
  questId: string | null;
  origin: string;
  closedAt: number | null;
  pinnedAt: number | null;
  doneAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChatFile {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface ChatMessageRow {
  id: number;
  chatId: string;
  role: ChatRole;
  text: string;
  files: ChatFile[];
  costUsd: number;
  tokens: number;
  createdAt: number;
}

export interface NewChat {
  id: string;
  agent: string;
  title: string;
  questId?: string | undefined;
  origin?: string | undefined;
}

export interface NewChatMessage {
  role: ChatRole;
  text: string;
  files?: ChatFile[] | undefined;
  costUsd?: number;
  tokens?: number;
}

export interface ChatMarks {
  pinned?: boolean | undefined;
  done?: boolean | undefined;
}

export interface ChatListFilter {
  questId?: string | undefined;
  limit?: number | undefined;
}

const ROLES: readonly ChatRole[] = ["user", "agent", "error", "system"];

function roleOf(value: string): ChatRole {
  return ROLES.find((role) => role === value) ?? "system";
}

function fileOf(value: unknown): ChatFile[] {
  if (typeof value !== "object" || value === null) return [];
  const id = "id" in value ? value.id : undefined;
  const name = "name" in value ? value.name : undefined;
  const mime = "mime" in value ? value.mime : undefined;
  const size = "size" in value ? value.size : undefined;
  if (typeof id !== "string" || typeof name !== "string" || typeof mime !== "string" || typeof size !== "number") return [];
  return [{ id, name, mime, size }];
}

export function parseChatFiles(json: string | null): ChatFile[] {
  if (json === null) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.flatMap(fileOf) : [];
  } catch {
    return [];
  }
}

interface ChatRecord {
  id: string;
  agent: string;
  title: string;
  runtime: string | null;
  session_id: string | null;
  quest_id: string | null;
  origin: string;
  closed_at: number | null;
  pinned_at: number | null;
  done_at: number | null;
  created_at: number;
  updated_at: number;
}

function chatOf(r: ChatRecord): ChatRow {
  return {
    id: r.id,
    agent: r.agent,
    title: r.title,
    runtime: r.runtime,
    sessionId: r.session_id,
    questId: r.quest_id,
    origin: r.origin,
    closedAt: r.closed_at,
    pinnedAt: r.pinned_at,
    doneAt: r.done_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class ChatsRepo {
  constructor(private readonly db: Db) {}

  create(chat: NewChat, now = Date.now()): ChatRow {
    this.db.run(
      this.db.qb.insertInto("chats").values({
        id: chat.id,
        agent: chat.agent,
        title: chat.title,
        quest_id: chat.questId ?? null,
        origin: chat.origin ?? "user",
        runtime: null,
        session_id: null,
        closed_at: null,
        pinned_at: null,
        done_at: null,
        created_at: now,
        updated_at: now,
      }),
    );
    return this.must(chat.id);
  }

  get(id: string): ChatRow | undefined {
    const row = this.db.get(this.db.qb.selectFrom("chats").selectAll().where("id", "=", id));
    return row === undefined ? undefined : chatOf(row);
  }

  must(id: string): ChatRow {
    const row = this.get(id);
    if (row === undefined) throw new Error(`unknown chat ${id}`);
    return row;
  }

  list(filter: ChatListFilter = {}): ChatRow[] {
    let query = this.db.qb.selectFrom("chats").selectAll();
    if (filter.questId !== undefined) query = query.where("quest_id", "=", filter.questId);
    return this.db
      .all(
        query
          .orderBy("updated_at", "desc")
          .orderBy("id")
          .limit(filter.limit ?? 200),
      )
      .map(chatOf);
  }

  open(): ChatRow[] {
    return this.db.all(this.db.qb.selectFrom("chats").selectAll().where("closed_at", "is", null).orderBy("updated_at")).map(chatOf);
  }

  bindSession(id: string, sessionId: string, runtime: string): void {
    this.db.run(this.db.qb.updateTable("chats").set({ session_id: sessionId, runtime }).where("id", "=", id));
  }

  close(id: string, now = Date.now()): boolean {
    return (
      this.db.run(
        this.db.qb.updateTable("chats").set({ closed_at: now, updated_at: now }).where("id", "=", id).where("closed_at", "is", null),
      ) > 0
    );
  }

  reopen(id: string, now = Date.now()): void {
    this.db.run(this.db.qb.updateTable("chats").set({ closed_at: null, updated_at: now }).where("id", "=", id));
  }

  mark(id: string, marks: ChatMarks, now = Date.now()): boolean {
    const at = (on: boolean) => (on ? now : null);
    const set = {
      ...(marks.pinned === undefined ? {} : { pinned_at: at(marks.pinned) }),
      ...(marks.done === undefined ? {} : { done_at: at(marks.done) }),
    };
    if (Object.keys(set).length === 0) return this.get(id) !== undefined;
    return this.db.run(this.db.qb.updateTable("chats").set(set).where("id", "=", id)) > 0;
  }

  remove(id: string): boolean {
    return this.db.run(this.db.qb.deleteFrom("chats").where("id", "=", id)) > 0;
  }

  addMessage(chatId: string, message: NewChatMessage, now = Date.now()): ChatMessageRow {
    const id = this.db.get(
      this.db.qb
        .insertInto("chat_messages")
        .values({
          chat_id: chatId,
          role: message.role,
          text: message.text,
          files_json: message.files === undefined || message.files.length === 0 ? null : JSON.stringify(message.files),
          cost_usd: message.costUsd ?? 0,
          tokens: message.tokens ?? 0,
          created_at: now,
        })
        .returning("id"),
    )?.id;
    this.db.run(this.db.qb.updateTable("chats").set({ updated_at: now }).where("id", "=", chatId));
    return {
      id: id ?? 0,
      chatId,
      role: message.role,
      text: message.text,
      files: message.files ?? [],
      costUsd: message.costUsd ?? 0,
      tokens: message.tokens ?? 0,
      createdAt: now,
    };
  }

  messages(chatId: string, limit = 100, before?: number): ChatMessageRow[] {
    let query = this.db.qb.selectFrom("chat_messages").selectAll().where("chat_id", "=", chatId);
    if (before !== undefined) query = query.where("id", "<", before);
    return this.db
      .all(query.orderBy("id", "desc").limit(limit))
      .reverse()
      .map((r) => ({
        id: r.id,
        chatId: r.chat_id,
        role: roleOf(r.role),
        text: r.text,
        files: parseChatFiles(r.files_json),
        costUsd: r.cost_usd,
        tokens: r.tokens,
        createdAt: r.created_at,
      }));
  }

  files(chatId: string): ChatFile[] {
    return this.db
      .all(this.db.qb.selectFrom("chat_messages").select("files_json").where("chat_id", "=", chatId).where("files_json", "is not", null))
      .flatMap((r) => parseChatFiles(r.files_json));
  }

  last(chatId: string): ChatMessageRow | undefined {
    return this.messages(chatId, 1).at(0);
  }

  cost(chatId: string): number {
    return (
      this.db.get(
        this.db.qb
          .selectFrom("chat_messages")
          .select((eb) => eb.fn.coalesce(eb.fn.sum<number>("cost_usd"), eb.lit(0)).as("usd"))
          .where("chat_id", "=", chatId),
      )?.usd ?? 0
    );
  }

  costSince(since: number, origin?: string): number {
    let query = this.db.qb
      .selectFrom("chat_messages")
      .innerJoin("chats", "chats.id", "chat_messages.chat_id")
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>("chat_messages.cost_usd"), eb.lit(0)).as("usd"))
      .where("chat_messages.created_at", ">=", since);
    if (origin !== undefined) query = query.where("chats.origin", "=", origin);
    return this.db.get(query)?.usd ?? 0;
  }
}
