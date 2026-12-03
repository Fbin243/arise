import { expect, test } from "bun:test";
import type { TranscriptPageInput } from "@arise/sdk/ports";
import { OpenCode } from "@opencode/client";
import { OPENCODE_VERSION } from "./policy.js";
import { createOpenCodeTranscriptPages } from "./transcript-pages.js";

function request(run: (url: URL, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return Object.assign(
    (resource: Parameters<typeof fetch>[0], init?: RequestInit) => Promise.resolve(run(new URL(String(resource)), init)),
    { preconnect: fetch.preconnect },
  );
}

function input(extra: Partial<TranscriptPageInput> = {}): TranscriptPageInput {
  return { questId: "q", sessionId: "s", limit: 20, maxBytes: 65536, signal: new AbortController().signal, ...extra };
}

function message(index: number) {
  return { id: `msg-${index}`, type: "user", time: { created: index }, text: `message ${index}` };
}

test("10000-message source only materializes requested pages and preserves opaque continuation", async () => {
  let materialized = 0;
  let transferred = 0;
  const limits: number[] = [];
  const endpoint = {
    url: "http://127.0.0.1:1234",
    headers: { authorization: "private-runtime-auth" },
    request: request((url, init) => {
      expect(url.pathname).toBe("/api/session/s/message");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(url.searchParams.get("order")).toBe("asc");
      const limit = Number(url.searchParams.get("limit"));
      limits.push(limit);
      const start = Number(url.searchParams.get("cursor") ?? 0);
      const data = Array.from({ length: Math.min(limit, 10000 - start) }, (_, offset) => {
        materialized += 1;
        return message(start + offset);
      });
      const text = JSON.stringify({ data, cursor: { next: String(start + limit) } });
      transferred += Buffer.byteLength(text);
      return new Response(text);
    }),
  };
  const port = createOpenCodeTranscriptPages(endpoint);
  const first = await port.transcriptPage(input());
  expect(first.ok).toBe(true);
  if (!first.ok) throw new Error("first page");
  expect(first.page.messages).toHaveLength(20);
  expect(first.page).toMatchObject({
    truncated: true,
    completeness: "more",
    consistency: "live",
    upstreamBounded: "contract-only",
    upstreamStorageBound: "unknown",
    clientVersion: OPENCODE_VERSION,
    serverVersionPolicy: OPENCODE_VERSION,
    serverCompatibility: "unverified",
  });
  const second = await port.transcriptPage(input({ cursor: first.page.nextCursor ?? undefined }));
  expect(second.ok).toBe(true);
  if (!second.ok) throw new Error("second page");
  expect(second.page.messages[0]?.id).toBe("msg-20");
  expect(materialized).toBe(40);
  expect(limits).toEqual([20, 20]);
  expect(transferred).toBeLessThan(65536);
});

test("uses the same message HTTP path and query as the SDK without inventing parameters", async () => {
  const urls: string[] = [];
  const transport = request((url) => {
    urls.push(url.toString());
    return Response.json({ data: [], cursor: {} });
  });
  const client = OpenCode.make({ baseUrl: "http://127.0.0.1:1234", fetch: transport });
  await client.message.list({ sessionID: "s", limit: 20, order: "asc" });
  await createOpenCodeTranscriptPages({ url: "http://127.0.0.1:1234", headers: {}, request: transport }).transcriptPage(input());
  expect(urls[1]).toBe(urls[0]);
});

test("byte overflow cancels before parsing or draining thousands of messages and has no fabricated continuation", async () => {
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new TextEncoder().encode("x".repeat(1024)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const port = createOpenCodeTranscriptPages({
    url: "http://127.0.0.1:1234",
    headers: {},
    request: request(() => new Response(stream)),
  });
  const result = await port.transcriptPage(input({ maxBytes: 1024 }));
  expect(result).toMatchObject({ ok: false, code: "transcript_page_too_large" });
  expect(JSON.stringify(result)).toContain("continuation is unknown");
  expect(cancelled).toBe(true);
  expect(pulls).toBeLessThanOrEqual(3);
});

test("rejects a runtime ignoring message limit and malformed response shapes", async () => {
  for (const data of [Array.from({ length: 21 }, (_, index) => message(index)), [{ type: "user", text: "private" }]]) {
    const port = createOpenCodeTranscriptPages({
      url: "http://127.0.0.1:1234",
      headers: {},
      request: request(() => Response.json({ data, cursor: {} })),
    });
    expect(await port.transcriptPage(input())).toMatchObject({ ok: false, code: "transcript_page_upstream_error" });
  }
});

test("privacy projection omits reasoning tools metadata and credential-bearing URLs", async () => {
  const port = createOpenCodeTranscriptPages({
    url: "http://127.0.0.1:1234",
    headers: {},
    request: request(() =>
      Response.json({
        data: [
          {
            id: "m",
            type: "assistant",
            time: { created: 1 },
            metadata: { password: "metadata-secret" },
            content: [
              { type: "reasoning", text: "reasoning-private" },
              { type: "tool", name: "exec", state: { input: { key: "tool-private" } } },
              {
                type: "text",
                text: "hello password=hunter2 Bearer private-token https://user:pass@example.com/path?key=url-secret#fragment sk-abcdefghijklm",
              },
            ],
          },
        ],
        cursor: {},
      }),
    ),
  });
  const result = await port.transcriptPage(input());
  const json = JSON.stringify(result);
  expect(result.ok).toBe(true);
  expect(json).toContain("hello");
  for (const secret of [
    "metadata-secret",
    "reasoning-private",
    "tool-private",
    "hunter2",
    "private-token",
    "url-secret",
    "user:pass",
    "sk-abcdefghijklm",
  ]) {
    expect(json).not.toContain(secret);
  }
});

test("unsupported endpoints and cross-session cursors fail before transport", async () => {
  let calls = 0;
  const transport = request(() => {
    calls += 1;
    return Response.json({ data: [], cursor: {} });
  });
  for (const url of ["https://example.com", "http://localhost:1234", "http://127.0.0.1:1234/path", "http://user:pass@127.0.0.1:1234"]) {
    expect(await createOpenCodeTranscriptPages({ url, headers: {}, request: transport }).transcriptPage(input())).toMatchObject({
      ok: false,
      code: "transcript_page_unsupported",
    });
  }
  expect(await createOpenCodeTranscriptPages().transcriptPage(input())).toMatchObject({ code: "transcript_page_unsupported" });
  const port = createOpenCodeTranscriptPages({ url: "http://127.0.0.1:1234", headers: {}, request: transport });
  for (const cursor of ["invalid", Buffer.from(JSON.stringify({ quest: "other", session: "s", next: "opaque" })).toString("base64url")]) {
    expect(await port.transcriptPage(input({ cursor }))).toMatchObject({ code: "transcript_page_invalid_cursor" });
  }
  expect(calls).toBe(0);
});

test("cancellation interrupts an active raw body and never reveals upstream failures", async () => {
  const controller = new AbortController();
  let cancelled = false;
  let started: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    start() {
      started?.();
    },
    cancel() {
      cancelled = true;
    },
  });
  const endpoint = { url: "http://127.0.0.1:1234", headers: {}, request: request(() => new Response(stream)) };
  const reading = createOpenCodeTranscriptPages(endpoint).transcriptPage(input({ signal: controller.signal }));
  await ready;
  controller.abort();
  expect(await reading).toMatchObject({ ok: false, code: "transcript_page_cancelled" });
  expect(cancelled).toBe(true);
  const failing = createOpenCodeTranscriptPages({
    ...endpoint,
    request: request(() => {
      throw new Error("password=private-error");
    }),
  });
  expect(JSON.stringify(await failing.transcriptPage(input()))).not.toContain("private-error");
});

test("deadline cancels a stalled raw stream and pre-cancelled requests never fetch", async () => {
  let cancelled = false;
  let calls = 0;
  const port = createOpenCodeTranscriptPages({
    url: "http://127.0.0.1:1234",
    headers: {},
    request: request(() => {
      calls += 1;
      return new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }),
      );
    }),
  });
  const signal = AbortSignal.abort();
  expect(await port.transcriptPage(input({ signal }))).toMatchObject({ code: "transcript_page_cancelled" });
  expect(calls).toBe(0);
  expect(await port.transcriptPage(input({ signal: AbortSignal.timeout(20) }))).toMatchObject({ code: "transcript_page_cancelled" });
  expect(cancelled).toBe(true);
});

test("nonadvancing cursors, invalid JSON, empty bodies and HTTP errors fail without echoing raw payloads", async () => {
  const cursor = Buffer.from(JSON.stringify({ quest: "q", session: "s", next: "repeated" })).toString("base64url");
  for (const response of [
    Response.json({ data: [], cursor: { next: "repeated" } }),
    new Response("password=private-json"),
    new Response(null),
    new Response("password=private-status", { status: 500 }),
  ]) {
    const result = await createOpenCodeTranscriptPages({
      url: "http://127.0.0.1:1234",
      headers: {},
      request: request(() => response),
    }).transcriptPage(input({ cursor }));
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain("private-");
  }
});

test("projected escaping and metadata stay inside the response byte budget", async () => {
  const result = await createOpenCodeTranscriptPages({
    url: "http://127.0.0.1:1234",
    headers: {},
    request: request(() => Response.json({ data: [message(1)], cursor: { next: "a".repeat(600) } })),
  }).transcriptPage(input({ maxBytes: 1024 }));
  expect(result).toMatchObject({ ok: false, code: "transcript_page_too_large" });
});

test("deadline returns while runtime transport startup is still pending", async () => {
  let resolveRequest: ((response: Response) => void) | undefined;
  const pending = new Promise<Response>((resolve) => {
    resolveRequest = resolve;
  });
  let cancelled = false;
  const port = createOpenCodeTranscriptPages({
    url: "http://127.0.0.1:1234",
    headers: {},
    request: request(() => pending),
  });
  expect(await port.transcriptPage(input({ signal: AbortSignal.timeout(20) }))).toMatchObject({ code: "transcript_page_cancelled" });
  resolveRequest?.(
    new Response(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      }),
    ),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(cancelled).toBe(true);
});
