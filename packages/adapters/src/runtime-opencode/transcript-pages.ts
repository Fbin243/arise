import type { TranscriptPageInput, TranscriptPageResult, TranscriptPagesPort } from "@arise/sdk/ports";
import { z } from "zod";
import type { Host } from "../opencode-client.js";
import { projectTranscriptPage } from "./transcript-page-projection.js";
import { OPENCODE_VERSION } from "./policy.js";

const cursorSchema = z.object({ quest: z.string(), session: z.string(), next: z.string().min(1).max(2048) });
const unsupported: TranscriptPageResult = {
  ok: false,
  code: "transcript_page_unsupported",
  error: "Bounded transcript transport unavailable",
  actionNeeded: "Connect an owned loopback OpenCode runtime endpoint; legacy transcript reads are not a bounded fallback",
};

function trusted(endpoint: Host["endpoint"]): endpoint is NonNullable<Host["endpoint"]> {
  if (endpoint === undefined) return false;
  try {
    const url = new URL(endpoint.url);
    return (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port !== "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === "" &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

function decode(input: TranscriptPageInput): string | undefined {
  if (input.cursor === undefined) return undefined;
  if (input.cursor.length > 4096) throw new Error("cursor");
  const parsed = cursorSchema.parse(JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")));
  if (parsed.quest !== input.questId || parsed.session !== input.sessionId) throw new Error("cursor");
  return parsed.next;
}

async function cappedBody(response: Response, input: TranscriptPageInput): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let cancellation: Promise<void> | undefined;
  let cancelFailed = false;
  let overflow = false;
  const abort = () => {
    cancellation = reader.cancel().catch(() => {
      cancelFailed = true;
    });
  };
  input.signal.addEventListener("abort", abort, { once: true });
  if (input.signal.aborted) abort();
  try {
    while (!input.signal.aborted) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > input.maxBytes) {
        await reader.cancel();
        overflow = true;
        break;
      }
      chunks.push(item.value);
    }
  } finally {
    input.signal.removeEventListener("abort", abort);
    await cancellation;
    reader.releaseLock();
  }
  if (cancelFailed) throw new Error("Transcript cancellation failed");
  return overflow || input.signal.aborted ? null : Buffer.concat(chunks).toString("utf8");
}

async function fetchPage(endpoint: NonNullable<Host["endpoint"]>, input: TranscriptPageInput, cursor: string | undefined) {
  const url = new URL(`/api/session/${encodeURIComponent(input.sessionId)}/message`, endpoint.url);
  url.searchParams.set("limit", String(input.limit));
  url.searchParams.set("order", "asc");
  if (cursor !== undefined) url.searchParams.set("cursor", cursor);
  const response = await endpoint.request(url, { headers: endpoint.headers, redirect: "error", signal: input.signal });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  if (response.body === null) return null;
  const text = await cappedBody(response, input);
  if (text === null) return "too-large";
  return projectTranscriptPage(JSON.parse(text), input.limit);
}

async function withDeadline(reading: Promise<TranscriptPageResult>, signal: AbortSignal): Promise<TranscriptPageResult> {
  let abort: (() => void) | undefined;
  const cancelled = new Promise<TranscriptPageResult>((resolve) => {
    abort = () => resolve({ ok: false, code: "transcript_page_cancelled", error: "Transcript read cancelled or deadline exceeded" });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([reading, cancelled]);
  } finally {
    if (abort !== undefined) signal.removeEventListener("abort", abort);
  }
}

async function read(endpoint: NonNullable<Host["endpoint"]>, input: TranscriptPageInput): Promise<TranscriptPageResult> {
  let cursor: string | undefined;
  try {
    cursor = decode(input);
  } catch {
    return { ok: false, code: "transcript_page_invalid_cursor", error: "Invalid transcript cursor" };
  }
  try {
    const result = await fetchPage(endpoint, input, cursor);
    if (input.signal.aborted)
      return { ok: false, code: "transcript_page_cancelled", error: "Transcript read cancelled or deadline exceeded" };
    if (result === "too-large")
      return { ok: false, code: "transcript_page_too_large", error: "Transcript byte budget exceeded; continuation is unknown" };
    if (result === null || (cursor !== undefined && result.next === cursor))
      return {
        ok: false,
        code: "transcript_page_upstream_error",
        error: "Runtime rejected the page or returned an invalid bounded response",
      };
    const nextCursor =
      result.next === null
        ? null
        : Buffer.from(JSON.stringify({ quest: input.questId, session: input.sessionId, next: result.next })).toString("base64url");
    const resultPage: TranscriptPageResult = {
      ok: true,
      page: {
        sessionId: input.sessionId,
        messages: result.messages,
        nextCursor,
        truncated: nextCursor !== null || result.messages.some((item) => item.truncated),
        completeness: nextCursor === null ? "complete" : "more",
        consistency: "live",
        upstreamStorageBound: "unknown",
        upstreamBounded: "contract-only",
        clientVersion: OPENCODE_VERSION,
        serverVersionPolicy: OPENCODE_VERSION,
        serverCompatibility: "unverified",
        privacy: "text-only-redacted",
      },
    };
    if (Buffer.byteLength(JSON.stringify(resultPage.page)) > input.maxBytes)
      return { ok: false, code: "transcript_page_too_large", error: "Projected transcript byte budget exceeded; continuation is unknown" };
    return resultPage;
  } catch {
    return input.signal.aborted
      ? { ok: false, code: "transcript_page_cancelled", error: "Transcript read cancelled or deadline exceeded" }
      : { ok: false, code: "transcript_page_upstream_error", error: "Unable to read bounded runtime transcript page" };
  }
}

export function createOpenCodeTranscriptPages(endpoint?: Host["endpoint"]): TranscriptPagesPort {
  return {
    transcriptPage(input) {
      if (!trusted(endpoint)) return Promise.resolve(unsupported);
      if (input.signal.aborted)
        return Promise.resolve({ ok: false, code: "transcript_page_cancelled", error: "Transcript read cancelled or deadline exceeded" });
      const bounded = {
        ...input,
        limit: Math.max(1, Math.min(50, Math.floor(input.limit) || 20)),
        maxBytes: Math.max(1024, Math.min(262144, Math.floor(input.maxBytes) || 65536)),
      };
      const signal = AbortSignal.any([input.signal, AbortSignal.timeout(5000)]);
      return withDeadline(read(endpoint, { ...bounded, signal }), signal);
    },
  };
}
