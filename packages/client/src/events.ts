import type { ActivityLine, ChangeNotice } from "@arise/sdk/ports";
import type { Fetcher } from "./api.js";
import { authenticatedFetch } from "./auth.js";

export interface EventHandlers {
  change?(changes: ChangeNotice[]): void;
  activity?(line: ActivityLine): void;
  error?(message: string): void;
}

export interface EventOptions {
  fetcher?: Fetcher;
  retryMs?: number;
}

const RETRY_MS = 3000;

interface Frame {
  event: string;
  data: string;
}

export function parseFrames(buffer: string): { frames: Frame[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const frames = parts.flatMap((block): Frame[] => {
    const lines = block.split("\n");
    const event = lines
      .find((l) => l.startsWith("event:"))
      ?.slice(6)
      .trim();
    const data = lines
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
    return event === undefined ? [] : [{ event, data }];
  });
  return { frames, rest };
}

function dispatch(frame: Frame, handlers: EventHandlers): void {
  if (frame.event !== "change" && frame.event !== "activity") return;
  const parsed: unknown = JSON.parse(frame.data);
  if (frame.event === "change" && Array.isArray(parsed)) handlers.change?.(parsed as ChangeNotice[]);
  if (frame.event === "activity" && typeof parsed === "object" && parsed !== null) handlers.activity?.(parsed as ActivityLine);
}

async function stream(url: string, fetcher: Fetcher, handlers: EventHandlers, signal: AbortSignal): Promise<void> {
  const res = await fetcher(url, { signal, headers: { accept: "text/event-stream" } });
  if (!res.ok || res.body === null) throw new Error(`events stream failed: HTTP ${String(res.status)}`);
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const { frames, rest } = parseFrames(buffer);
    buffer = rest;
    for (const frame of frames) dispatch(frame, handlers);
  }
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function follow(
  target: { url: string; fetcher: Fetcher; retryMs: number },
  handlers: EventHandlers,
  signal: AbortSignal,
): Promise<void> {
  const { url, fetcher, retryMs } = target;
  while (!signal.aborted) {
    try {
      await stream(url, fetcher, handlers, signal);
    } catch (e) {
      if (!signal.aborted) handlers.error?.(e instanceof Error ? e.message : String(e));
    }
    await pause(retryMs, signal);
  }
}

export function subscribeEvents(baseUrl: string, handlers: EventHandlers, options: EventOptions = {}): () => void {
  const controller = new AbortController();
  const fetcher = options.fetcher ?? authenticatedFetch;
  const url = `${baseUrl.replace(/\/$/, "")}/api/events`;
  void follow({ url, fetcher, retryMs: options.retryMs ?? RETRY_MS }, handlers, controller.signal);
  return () => controller.abort();
}
