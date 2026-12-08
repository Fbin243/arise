import { fallbackValue, type TranscriptEntry, type TranscriptPort, type TranscriptSession } from "@arise/sdk/ports";
import { inputSummary, shorten } from "./activity.js";

export const TRANSCRIPT_CAP = 20_000;

const MAX_PAGES = 50;
const MAX_MESSAGES = 10_000;
const SESSION_PAGE = 100;
const MESSAGE_PAGE = 200;

interface RawContent {
  type: string;
  text?: string | undefined;
}

export interface RawToolState {
  status: string;
  input?: unknown;
  content?: readonly RawContent[] | undefined;
  error?: { message: string } | undefined;
}

interface RawPart {
  type: string;
  text?: string | undefined;
  name?: string | undefined;
  state?: RawToolState | undefined;
  time?: { created: number } | undefined;
}

export interface RawMessage {
  type: string;
  text?: string | undefined;
  time?: { created: number } | undefined;
  content?: readonly RawPart[] | undefined;
  error?: { message: string } | undefined;
}

export interface TranscriptSessionInfo {
  id: string;
  title?: string | undefined;
  cost: number;
  time: { created: number };
  metadata?: Record<string, unknown> | undefined;
}

interface Page {
  cursor: { next?: string | null | undefined };
}

export interface TranscriptHost {
  sessions: {
    list(input: { search: string; limit: number; cursor?: string | undefined }): Promise<Page & { data: readonly TranscriptSessionInfo[] }>;
    get(input: { sessionID: string }): Promise<TranscriptSessionInfo>;
  };
  message: {
    list(input: {
      sessionID: string;
      order?: "asc";
      limit: number;
      cursor?: string | undefined;
    }): Promise<Page & { data: readonly unknown[] }>;
  };
}

export interface Capped {
  text: string;
  truncated: boolean;
}

export function cap(text: string, max = TRANSCRIPT_CAP): Capped {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function optional(value: unknown, check: (v: unknown) => boolean): boolean {
  return value === undefined || check(value);
}

function isString(value: unknown): boolean {
  return typeof value === "string";
}

function isTime(value: unknown): boolean {
  const r = asRecord(value);
  return r !== null && typeof r["created"] === "number";
}

function isMessageError(value: unknown): boolean {
  const r = asRecord(value);
  return r !== null && typeof r["message"] === "string";
}

function isContent(value: unknown): value is RawContent {
  const r = asRecord(value);
  return r !== null && typeof r["type"] === "string" && optional(r["text"], isString);
}

function isToolState(value: unknown): boolean {
  const r = asRecord(value);
  if (r === null || typeof r["status"] !== "string") return false;
  const content = r["content"];
  return optional(r["error"], isMessageError) && optional(content, Array.isArray) && (!Array.isArray(content) || content.every(isContent));
}

function isRawPart(value: unknown): value is RawPart {
  const r = asRecord(value);
  return (
    r !== null &&
    typeof r["type"] === "string" &&
    optional(r["text"], isString) &&
    optional(r["name"], isString) &&
    optional(r["time"], isTime) &&
    optional(r["state"], isToolState)
  );
}

export function isRawMessage(value: unknown): value is RawMessage {
  const r = asRecord(value);
  if (r === null || typeof r["type"] !== "string") return false;
  const content = r["content"];
  return (
    optional(r["text"], isString) &&
    optional(r["time"], isTime) &&
    optional(r["error"], isMessageError) &&
    optional(content, Array.isArray) &&
    (!Array.isArray(content) || content.every(isRawPart))
  );
}

function stringifyInput(input: unknown): string {
  return typeof input === "string" ? input : JSON.stringify(input ?? {}, null, 2);
}

function contentText(content: readonly RawContent[] | undefined): string {
  return (content ?? [])
    .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
    .filter((t) => t !== "")
    .join("\n");
}

function toolOutput(state: RawToolState | undefined): { status: "completed" | "error" | "running"; output: string } {
  if (state === undefined) return { status: "running", output: "" };
  switch (state.status) {
    case "completed":
      return { status: "completed", output: contentText(state.content) };
    case "error":
      return { status: "error", output: state.error?.message ?? contentText(state.content) };
    default:
      return { status: "running", output: "" };
  }
}

function toolEntry(part: RawPart, ts: number): TranscriptEntry {
  const input = cap(stringifyInput(part.state?.input));
  const { status, output } = toolOutput(part.state);
  const out = cap(output);
  return {
    kind: "tool",
    ts,
    name: part.name ?? "tool",
    summary: shorten(inputSummary(asRecord(part.state?.input) ?? {})),
    input: input.text,
    output: out.text,
    status,
    truncated: input.truncated || out.truncated,
  };
}

function partEntries(part: RawPart, ts: number): TranscriptEntry[] {
  const at = part.time?.created ?? ts;
  switch (part.type) {
    case "text":
      return (part.text ?? "").trim() === "" ? [] : [{ kind: "text", ts: at, ...cap(part.text ?? "") }];
    case "reasoning":
      return (part.text ?? "").trim() === "" ? [] : [{ kind: "reasoning", ts: at, ...cap(part.text ?? "") }];
    case "tool":
      return [toolEntry(part, at)];
    default:
      return [];
  }
}

function assistantEntries(message: RawMessage, ts: number): TranscriptEntry[] {
  const entries = (message.content ?? []).flatMap((part) => partEntries(part, ts));
  if (message.error) entries.push({ kind: "error", ts, text: message.error.message });
  return entries;
}

function messageEntries(message: RawMessage): TranscriptEntry[] {
  const ts = message.time?.created ?? 0;
  switch (message.type) {
    case "user":
    case "synthetic":
      return [{ kind: "prompt", ts, ...cap(message.text ?? "") }];
    case "assistant":
      return assistantEntries(message, ts);
    default:
      return [];
  }
}

export function toTranscriptEntries(messages: readonly unknown[]): TranscriptEntry[] {
  return messages.filter(isRawMessage).flatMap(messageEntries);
}

function metaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = meta?.[key];
  return typeof value === "string" ? value : undefined;
}

function agentOf(session: TranscriptSessionInfo): string {
  const fromMeta = metaString(session.metadata, "agent");
  if (fromMeta !== undefined && fromMeta !== "") return fromMeta;
  const title = session.title ?? "";
  const colon = title.indexOf(":");
  return colon > 0 ? title.slice(0, colon) : "unknown";
}

export async function discoverSessions(
  host: TranscriptHost,
  questId: string,
  known: readonly string[],
  report: (message: string) => void,
): Promise<TranscriptSessionInfo[]> {
  const found = new Map<string, TranscriptSessionInfo>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await host.sessions.list({ search: questId.slice(0, 8), limit: SESSION_PAGE, cursor });
    for (const session of res.data) {
      if (metaString(session.metadata, "questId") === questId) found.set(session.id, session);
    }
    cursor = res.cursor.next ?? undefined;
    if (cursor === undefined) break;
  }
  for (const sessionID of known) {
    if (found.has(sessionID)) continue;
    const session = await fallbackValue(host.sessions.get({ sessionID }), null, (message) => {
      report(`session ${sessionID}: ${message}`);
    });
    if (session !== null) found.set(sessionID, session);
  }
  return [...found.values()].sort((a, b) => a.time.created - b.time.created);
}

export interface MessageListing {
  messages: RawMessage[];
  more: boolean;
}

export async function listMessages(host: TranscriptHost, sessionID: string, max = MAX_MESSAGES): Promise<MessageListing> {
  const messages: RawMessage[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await host.message.list(
      cursor === undefined ? { sessionID, order: "asc", limit: MESSAGE_PAGE } : { sessionID, limit: MESSAGE_PAGE, cursor },
    );
    messages.push(...res.data.filter(isRawMessage));
    cursor = res.cursor.next ?? undefined;
    if (messages.length >= max) {
      return { messages: messages.slice(0, max), more: messages.length > max || cursor !== undefined };
    }
    if (cursor === undefined) return { messages, more: false };
  }
  return { messages, more: true };
}

function buildSession(session: TranscriptSessionInfo, { messages, more }: MessageListing): TranscriptSession {
  const entries = toTranscriptEntries(messages);
  if (more) {
    const ts = messages[messages.length - 1]?.time?.created ?? session.time.created;
    entries.push({
      kind: "text",
      ts,
      text: `Transcript truncated: showing the first ${String(messages.length)} messages`,
      truncated: true,
    });
  }
  return {
    sessionId: session.id,
    agent: agentOf(session),
    title: session.title ?? "",
    created: session.time.created,
    cost: session.cost,
    entries,
  };
}

function sessionReader(host: TranscriptHost): (sessionID: string) => Promise<MessageListing> {
  const pending = new Map<string, Promise<MessageListing>>();
  const waiting: (() => void)[] = [];
  let active = 0;
  async function load(sessionID: string): Promise<MessageListing> {
    if (active >= 4)
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    else active += 1;
    try {
      return await listMessages(host, sessionID);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }
  return (sessionID) => {
    const previous = pending.get(sessionID);
    if (previous !== undefined) return previous;
    const request = load(sessionID).finally(() => {
      pending.delete(sessionID);
    });
    pending.set(sessionID, request);
    return request;
  };
}

export function createOpenCodeTranscript(host: TranscriptHost): TranscriptPort {
  const pending = new Map<string, Promise<TranscriptSession[]>>();
  const read = sessionReader(host);
  async function load(questId: string, knownSessionIds: readonly string[]): Promise<TranscriptSession[]> {
    const problems: string[] = [];
    const sessions = await discoverSessions(host, questId, knownSessionIds, (message) => {
      problems.push(message);
    });
    const out = await Promise.all(sessions.map(async (session) => buildSession(session, await read(session.id))));
    if (problems.length > 0) {
      out.push({
        sessionId: "",
        agent: "opencode",
        title: "transcript",
        created: 0,
        cost: 0,
        entries: problems.map((text) => ({ kind: "error", ts: 0, text })),
      });
    }
    return out;
  }
  return {
    transcript(questId, knownSessionIds) {
      const key = JSON.stringify([questId, [...new Set(knownSessionIds)].sort()]);
      const previous = pending.get(key);
      if (previous !== undefined) return previous;
      const request = load(questId, knownSessionIds).finally(() => {
        pending.delete(key);
      });
      pending.set(key, request);
      return request;
    },
  };
}
