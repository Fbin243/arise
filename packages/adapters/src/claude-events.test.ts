import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { createEventStream } from "@arise/sdk/ports";
import { ClaudeEvents } from "./claude-events.js";
import type { Host } from "./opencode-client.js";

type Event = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

function eventHost() {
  const events = createEventStream<Event>();
  const client = OpenCode.make({ baseUrl: "http://fake.invalid" });
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => events.close(),
    event: {
      subscribe: ((options?: { signal?: AbortSignal }) => {
        options?.signal?.addEventListener("abort", () => events.close(), { once: true });
        return events;
      }) as Host["event"]["subscribe"],
    },
  };
  return { host, events };
}

test("new account events reach existing filtered subscribers and abort cleans up readers", async () => {
  const warnings: string[] = [];
  const bus = new ClaudeEvents((message) => warnings.push(message));
  const first = eventHost();
  const second = eventHost();
  const stop = new AbortController();
  const iterator = bus.subscribe({ types: ["session.text.delta"], signal: stop.signal })[Symbol.asyncIterator]();
  const next = iterator.next();
  bus.attach(first.host);
  bus.attach(second.host);
  second.events.emit({
    id: "second",
    created: 1,
    type: "session.text.delta",
    data: { sessionID: "two", assistantMessageID: "message", ordinal: 0, delta: "second account" },
  });
  expect((await next).value).toMatchObject({ data: { sessionID: "two", delta: "second account" } });
  const again = iterator.next();
  first.events.emit({
    id: "ignored",
    created: 1,
    type: "session.reasoning.delta",
    data: { sessionID: "one", assistantMessageID: "message", ordinal: 0, delta: "ignored" },
  });
  first.events.emit({
    id: "first",
    created: 1,
    type: "session.text.delta",
    data: { sessionID: "one", assistantMessageID: "message", ordinal: 0, delta: "first account" },
  });
  expect((await again).value).toMatchObject({ data: { sessionID: "one" } });
  stop.abort();
  expect((await iterator.next()).done).toBe(true);
  await bus.close();
  expect(warnings).toEqual([]);
  const cancelled = new AbortController();
  cancelled.abort();
  expect((await bus.subscribe({ signal: cancelled.signal })[Symbol.asyncIterator]().next()).done).toBe(true);
});
