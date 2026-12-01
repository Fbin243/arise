import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

function streamed(chunks: string[], cancel?: () => void) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
      ...(cancel === undefined ? {} : { cancel }),
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

it("redacts sensitive links and credentials from observed log frames", async () => {
  const { client } = await setup({
    reply: () =>
      streamed(['event: log\ndata: {"url":"http://localhost/auth?token=private-log-fixture","authorization":"Bearer private-value"}\n\n']),
  });
  try {
    const result = await client.callTool({ name: "arise_daemon_logs_observe", arguments: { timeoutSec: 1 } });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).not.toContain("private-log-fixture");
    expect(JSON.stringify(result)).not.toContain("private-value");
  } finally {
    await client.close();
  }
});

it("parses fragmented UTF-8 CRLF and multiline data without inventing cursors", async () => {
  const { client, calls } = await setup({
    reply: () => streamed(["event: change\r", '\ndata: {"text":\r\ndata: "hello"}\r\n\r\n', ":comment\n\n", "data: plain\n\n"]),
  });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: { maxEvents: 10, timeoutSec: 1 } });
    expect(result.structuredContent).toEqual({
      data: {
        events: [
          { event: "change", data: { text: "hello" } },
          { event: "message", data: "plain" },
        ],
        truncated: false,
        timedOut: false,
      },
    });
    expect(calls[0]?.url.pathname).toBe("/api/events");
    expect(calls[0]?.authorization).toBe("Bearer fixture-token");
    expect(calls[0]?.accept).toBe("text/event-stream");
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
  } finally {
    await client.close();
  }
});

it("caps events and cancels the stream immediately", async () => {
  let cancelled = false;
  const { client, calls } = await setup({
    reply: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('event: log\ndata: {"a":1}\n\ndata: ignored\n\n'));
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
  });
  try {
    const result = await client.callTool({ name: "arise_daemon_logs_observe", arguments: { maxEvents: 1, level: "warn" } });
    expect(result.structuredContent).toEqual({ data: { events: [{ event: "log", data: { a: 1 } }], truncated: true, timedOut: false } });
    expect(cancelled).toBe(true);
    expect(calls[0]?.url.searchParams.get("level")).toBe("warn");
  } finally {
    await client.close();
  }
});

it("bounds unterminated frames, aggregate bytes and event retention through the shared transport parser", async () => {
  for (const text of ["x".repeat(70_000), `: ${"x".repeat(60_000)}\n\n`.repeat(20)]) {
    const { client } = await setup({ reply: () => streamed([text]) });
    try {
      const result = await client.callTool({ name: "arise_events_observe", arguments: { maxEvents: 200 } });
      expect(result.structuredContent).toEqual({ data: { events: [], truncated: true, timedOut: false } });
    } finally {
      await client.close();
    }
  }
  const bytes = new TextEncoder().encode('data: "☃"\n\n');
  const { client } = await setup({
    reply: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
          },
        }),
      ),
  });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: { maxEvents: 2 } });
    expect(result.structuredContent).toEqual({ data: { events: [{ event: "message", data: "☃" }], truncated: false, timedOut: false } });
  } finally {
    await client.close();
  }
});

it("times out idle streams and cancels their readers", async () => {
  let cancelled = false;
  const { client } = await setup({
    reply: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }),
      ),
  });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: { timeoutSec: 1 } });
    expect(result.structuredContent).toEqual({ data: { events: [], truncated: false, timedOut: true } });
    expect(cancelled).toBe(true);
  } finally {
    await client.close();
  }
});

it("bounds transport startup and late body cleanup even when the fetcher ignores abort", async () => {
  const opened = Promise.withResolvers<Response>();
  let cancelled = false;
  const { client, calls } = await setup({ reply: () => opened.promise });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: { timeoutSec: 1 } });
    expect(result.structuredContent).toEqual({ data: { events: [], truncated: false, timedOut: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(true);
    opened.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }),
      ),
    );
    await opened.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toBe(true);
  } finally {
    await client.close();
  }
});

it("reader cancellation that never settles cannot hold a completed bounded observation open", async () => {
  const { client } = await setup({
    reply: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("data: 1\n\n"));
          },
          cancel: () => new Promise<void>(() => undefined),
        }),
      ),
  });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: { maxEvents: 1, timeoutSec: 1 } });
    expect(result.structuredContent).toEqual({ data: { events: [{ event: "message", data: 1 }], truncated: true, timedOut: false } });
  } finally {
    await client.close();
  }
});

it.each(["cancel", "disconnect"] as const)("releases idle readers on client %s", async (action) => {
  const opened = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  const { client } = await setup({
    reply: () => {
      opened.resolve();
      return new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled.resolve();
          },
        }),
      );
    },
  });
  const controller = new AbortController();
  const pending = client.callTool({ name: "arise_events_observe", arguments: { timeoutSec: 30 } }, undefined, {
    signal: controller.signal,
  });
  const settled = pending.then(
    () => "complete",
    () => "cancelled",
  );
  await opened.promise;
  if (action === "cancel") controller.abort();
  else await client.close();
  expect(await settled).toBe("cancelled");
  await cancelled.promise;
  expect(true).toBe(true);
  await client.close();
});

it.each([401, 403, 501])("retains HTTP %s errors without reading a stream or retrying", async (status) => {
  const { client, calls } = await setup({ reply: () => Response.json({ error: "unavailable" }, { status }) });
  try {
    const result = await client.callTool({ name: "arise_events_observe", arguments: {} });
    expect(result.structuredContent).toMatchObject({ error: { httpStatus: status } });
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});
