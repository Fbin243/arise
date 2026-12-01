import { describe, expect, test } from "bun:test";
import { createApiClient, type Fetcher } from "./api.js";
import { createConnectionFetch, resolveDaemonConnection } from "./connection.js";
import { observeEvents, observeLogs, type ObservationFrame } from "./observation.js";

function fixture(text: string, chunkSize = 1024) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunkSize));
      offset = Math.min(offset + chunkSize, bytes.length);
    },
    cancel() {
      cancelled = true;
    },
  });
  const api = createApiClient("http://127.0.0.1:7777", async () => new Response(body));
  return { api, cancelled: () => cancelled };
}

describe("bounded HTTP observations", () => {
  test("actual loopback responses finish bounded observations without aborting before reader cleanup", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("event: ready\ndata: {}\n\n"));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    });
    try {
      const api = createApiClient(`http://127.0.0.1:${server.port}`, fetch);
      const frames: ObservationFrame[] = [];
      expect(await observeEvents(api, { maxEvents: 1, timeoutSec: 1 }, (frame) => frames.push(frame))).toEqual({
        type: "summary",
        count: 1,
        truncated: true,
        timedOut: false,
      });
      expect(frames).toEqual([
        { type: "event", event: "ready", data: {} },
        { type: "summary", count: 1, truncated: true, timedOut: false },
      ]);
      expect(await observeEvents(api, { maxEvents: 2, timeoutSec: 1 }, () => undefined)).toEqual({
        type: "summary",
        count: 1,
        truncated: false,
        timedOut: true,
      });
    } finally {
      await server.stop(true);
    }
  });

  test("parses chunked UTF-8 CRLF, comments, multiline data and emits one terminal summary", async () => {
    const { api } = fixture(': keepalive\r\n\r\nevent: changed\r\ndata: {"text":\r\ndata: "雪☃"}\r\n\r\ndata: plain\n\n', 1);
    const frames: ObservationFrame[] = [];
    const result = await observeEvents(api, {}, (frame) => frames.push(frame));
    expect(frames).toEqual([
      { type: "event", event: "changed", data: { text: "雪☃" } },
      { type: "event", event: "message", data: "plain" },
      { type: "summary", count: 2, truncated: false, timedOut: false },
    ]);
    expect(frames[2]).toEqual(result);
  });

  test("caps frames without collecting a stream and cancels the body", async () => {
    const stream = fixture("data: 1\n\n".repeat(5000), 16);
    const frames: ObservationFrame[] = [];
    expect(await observeEvents(stream.api, { maxEvents: 2 }, (frame) => frames.push(frame))).toEqual({
      type: "summary",
      count: 2,
      truncated: true,
      timedOut: false,
    });
    expect(frames).toHaveLength(3);
    expect(stream.cancelled()).toBe(true);
  });

  test("bounds incomplete frames and total heartbeat bytes", async () => {
    for (const text of [`data: ${"x".repeat(70_000)}`, ": heartbeat\n\n".repeat(100_000)]) {
      const frames: ObservationFrame[] = [];
      const stream = fixture(text);
      const summary = await observeEvents(stream.api, {}, (frame) => frames.push(frame));
      expect(summary.truncated).toBe(true);
      expect(summary.count).toBe(0);
      expect(frames).toHaveLength(1);
      expect(stream.cancelled()).toBe(true);
    }
  });

  test("uses fixed authenticated endpoints and level query without reconnecting", async () => {
    const calls: string[] = [];
    const fetcher: Fetcher = async (input, init) => {
      calls.push(String(input));
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-token");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response("data: {}\n\n", { headers: { "content-type": "text/event-stream" } });
    };
    const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:7777" }, {});
    const api = createApiClient(
      connection.baseUrl,
      createConnectionFetch(connection, async () => "fixture-token", fetcher),
    );
    await observeEvents(api, {}, () => undefined);
    await observeLogs(api, { level: "warn" }, () => undefined);
    expect(calls).toEqual(["http://127.0.0.1:7777/api/events", "http://127.0.0.1:7777/api/logs/stream?level=warn"]);
  });

  test("redacts structured credentials, reflected event names and private links", async () => {
    const stream = fixture(
      'event: token=fixture-secret\ndata: {"token":"fixture-secret","message":"fixture-secret","url":"https://host/auth?token=private-link"}\n\n',
    );
    const frames: ObservationFrame[] = [];
    await observeLogs(stream.api, {}, (frame) => frames.push(frame));
    const text = JSON.stringify(frames);
    expect(text).not.toContain("fixture-secret");
    expect(text).not.toContain("private-link");
    expect(text).toContain("[REDACTED]");
  });

  test("validates limits before transport", async () => {
    let calls = 0;
    const api = createApiClient("http://127.0.0.1:7777", async () => {
      calls += 1;
      return new Response("");
    });
    for (const timeoutSec of [0, 31, 1.5, Number.NaN]) {
      await expect(observeEvents(api, { timeoutSec }, () => undefined)).rejects.toMatchObject({ status: 422 });
    }
    for (const maxEvents of [0, 201, 1.5]) {
      await expect(observeEvents(api, { maxEvents }, () => undefined)).rejects.toMatchObject({ status: 422 });
    }
    expect(calls).toBe(0);
  });

  test("does not emit incomplete frames on clean disconnect", async () => {
    const stream = fixture("data: hidden");
    const frames: ObservationFrame[] = [];
    await observeEvents(stream.api, {}, (frame) => frames.push(frame));
    expect(frames).toEqual([{ type: "summary", count: 0, truncated: false, timedOut: false }]);
  });

  test("preserves HTTP status but never reads reflected private error bodies", async () => {
    const api = createApiClient("http://127.0.0.1:7777", async () => new Response("private-token-value", { status: 401 }));
    await expect(observeEvents(api, {}, () => undefined)).rejects.toMatchObject({
      status: 401,
      message: "Observation HTTP 401",
    });
  });

  test("reports transport disconnect without reflecting exception text", async () => {
    const api = createApiClient("http://127.0.0.1:7777", async () => {
      throw new Error("private-token-value");
    });
    await expect(observeEvents(api, {}, () => undefined)).rejects.toMatchObject({
      status: 502,
      message: "Observation disconnected",
    });
  });

  test("cancels a blocked read and removes the pending operation", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode("data: 1\n\n"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const api = createApiClient("http://127.0.0.1:7777", async () => new Response(body));
    await expect(observeEvents(api, { signal: controller.signal }, () => controller.abort())).rejects.toMatchObject({ status: 499 });
    expect(cancelled).toBe(true);
  });

  test("does not open transport for an already cancelled observation", async () => {
    let calls = 0;
    const api = createApiClient("http://127.0.0.1:7777", async () => {
      calls += 1;
      return new Response("");
    });
    await expect(observeEvents(api, { signal: AbortSignal.abort() }, () => undefined)).rejects.toMatchObject({ status: 499 });
    expect(calls).toBe(0);
  });

  test("deadline bounds a stalled open even when the fetcher ignores cancellation", async () => {
    const api = createApiClient("http://127.0.0.1:7777", () => new Promise<Response>(() => undefined));
    const frames: ObservationFrame[] = [];
    const summary = await observeEvents(api, { timeoutSec: 1 }, (frame) => frames.push(frame));
    expect(summary).toEqual({ type: "summary", count: 0, truncated: false, timedOut: true });
    expect(frames).toEqual([summary]);
  });

  test("deadline bounds a stalled reader even when its cancel callback never settles", async () => {
    const body = new ReadableStream<Uint8Array>({ cancel: () => new Promise<void>(() => undefined) });
    const api = createApiClient("http://127.0.0.1:7777", async () => new Response(body));
    expect(await observeEvents(api, { timeoutSec: 1 }, () => undefined)).toEqual({
      type: "summary",
      count: 0,
      truncated: false,
      timedOut: true,
    });
  });

  test("rejects a missing body and cancels failed HTTP bodies without reading them", async () => {
    const missing = createApiClient("http://127.0.0.1:7777", async () => new Response(null));
    await expect(observeEvents(missing, {}, () => undefined)).rejects.toMatchObject({ status: 502 });
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const failure = createApiClient("http://127.0.0.1:7777", async () => new Response(body, { status: 403 }));
    await expect(observeEvents(failure, {}, () => undefined)).rejects.toMatchObject({ status: 403 });
    expect(cancelled).toBe(true);
  });

  test("read failures and cancellation failures cannot reflect private exception text", async () => {
    for (const failCancel of [true, false]) {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (failCancel) controller.enqueue(new TextEncoder().encode("data: 1\n\n"));
          else controller.error(new Error("private-fixture"));
        },
        cancel() {
          throw new Error("private-fixture");
        },
      });
      const api = createApiClient("http://127.0.0.1:7777", async () => new Response(body));
      await expect(observeEvents(api, { maxEvents: 1 }, () => undefined)).rejects.toMatchObject({
        status: 502,
        message: "Observation disconnected",
      });
    }
  });

  test("cancels responses arriving after cancellation without emitting frames", async () => {
    const pending = Promise.withResolvers<Response>();
    const controller = new AbortController();
    let cancelled = false;
    const api = createApiClient("http://127.0.0.1:7777", async () => pending.promise);
    const frames: ObservationFrame[] = [];
    const observation = observeEvents(api, { signal: controller.signal }, (frame) => frames.push(frame));
    controller.abort();
    await expect(observation).rejects.toMatchObject({ status: 499 });
    pending.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }),
      ),
    );
    await pending.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toBe(true);
    expect(frames).toHaveLength(0);
  });
});
