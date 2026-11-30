import { expect, test } from "bun:test";
import { ChannelRegistry } from "@arise/core";
import { channelTargets, rebuildChannels, routeChannelSignal } from "./channels.js";
import type { QuestService } from "./quest-service.js";

function engineOf(extra: Record<string, unknown> = {}): QuestService {
  const { signal, ...rest } = extra;
  return {
    channels: new ChannelRegistry(),
    automation: { channelReceive: new Map() },
    config: { baseRegistries: { channels: new Map() }, repos: new Map() },
    commands: { signal: signal ?? (async () => undefined) },
    extraChannels: [],
    modules: { channels: () => [] },
    store: { quests: { get: () => undefined, all: () => [] } },
    home: "/tmp",
    ...rest,
  } as unknown as QuestService;
}

test("registers integration channels onto the engine registry", () => {
  const channels = new ChannelRegistry();
  const engine = engineOf({
    channels,
    modules: {
      channels: () => [{ id: "team", send: async () => undefined }],
    },
  });
  rebuildChannels(engine, { abort: new AbortController(), ids: new Set() });
  expect(channels.get("team")?.id).toBe("team");
  expect(channels.get("local")?.id).toBe("local");
});

test("routes a receive signal only to the correlated quest", async () => {
  const applied: string[] = [];
  const engine = engineOf({
    store: {
      quests: {
        get: (id: string) => (id === "q1" || id === "q2" ? { id } : undefined),
      },
    },
    signal: async (id: string) => {
      applied.push(id);
    },
  });
  await routeChannelSignal(engine, "team", { kind: "decide", choice: "approve", quest: "q1" });
  await routeChannelSignal(engine, "team", { kind: "decide", choice: "approve", quest: "q2" });
  expect(applied).toEqual(["q1", "q2"]);
});

test("drops a receive signal without quest correlation", async () => {
  const applied: string[] = [];
  const engine = engineOf({
    store: { quests: { get: (id: string) => (id === "q1" ? { id } : undefined) } },
    signal: async (id: string) => {
      applied.push(id);
    },
  });
  await routeChannelSignal(engine, "team", { kind: "decide", choice: "approve" });
  expect(applied).toEqual([]);
  expect(engine.automation.channelReceive.get("team")).toMatchObject({ ok: false, detail: "signal missing quest" });
});

test("drops a receive signal for an unknown quest", async () => {
  const applied: string[] = [];
  const engine = engineOf({
    store: { quests: { get: () => undefined } },
    signal: async (id: string) => {
      applied.push(id);
    },
  });
  await routeChannelSignal(engine, "team", { kind: "decide", choice: "approve", quest: "missing" });
  expect(applied).toEqual([]);
  expect(engine.automation.channelReceive.get("team")).toMatchObject({ ok: false, detail: "unknown quest missing" });
});

test("removes stale channels on rebuild and replaces send handlers", async () => {
  const channels = new ChannelRegistry();
  const sent: string[] = [];
  const session = { abort: new AbortController(), ids: new Set<string>() };
  let live: Array<{ id: string; send: (message: { text: string }) => Promise<void> }> = [
    {
      id: "team",
      send: async (message) => {
        sent.push(`old:${message.text}`);
      },
    },
    { id: "gone", send: async () => undefined },
  ];
  const engine = engineOf({
    channels,
    modules: { channels: () => live },
  });
  rebuildChannels(engine, session);
  expect(channels.get("gone")?.id).toBe("gone");
  live = [
    {
      id: "team",
      send: async (message) => {
        sent.push(`new:${message.text}`);
      },
    },
  ];
  rebuildChannels(engine, session);
  expect(channels.get("gone")).toBeUndefined();
  expect(channels.get("local")?.id).toBe("local");
  await channels.send("team", { questId: "q", kind: "info", text: "hi" });
  expect(sent).toEqual(["new:hi"]);
});

test("aborts the previous receive loop on rebuild and records receive failures", async () => {
  const session = { abort: new AbortController(), ids: new Set<string>() };
  let aborted = 0;
  session.abort.signal.addEventListener("abort", () => {
    aborted++;
  });
  const engine = engineOf({
    modules: {
      channels: () => [
        {
          id: "inbox",
          send: async () => undefined,
          receive() {
            return {
              [Symbol.asyncIterator]() {
                return {
                  next: () => Promise.reject(new Error("disconnected")),
                };
              },
            };
          },
        },
      ],
    },
  });
  rebuildChannels(engine, session);
  rebuildChannels(engine, session);
  expect(aborted).toBe(1);
  await Promise.resolve();
  await Promise.resolve();
  expect(engine.automation.channelReceive.get("inbox")).toMatchObject({ ok: false, detail: "disconnected" });
});

test("close aborts receive so a later signal is not routed", async () => {
  const applied: string[] = [];
  let release: (signal: { kind: "decide"; choice: string; quest: string }) => void = () => undefined;
  const pending = new Promise<{ kind: "decide"; choice: string; quest: string }>((resolve) => {
    release = resolve;
  });
  const session = { abort: new AbortController(), ids: new Set<string>() };
  const engine = engineOf({
    store: { quests: { get: (id: string) => (id === "q1" ? { id } : undefined) } },
    signal: async (id: string) => {
      applied.push(id);
    },
    modules: {
      channels: () => [
        {
          id: "inbox",
          send: async () => undefined,
          receive() {
            return {
              [Symbol.asyncIterator]() {
                let done = false;
                return {
                  async next() {
                    if (done) return { done: true, value: undefined };
                    done = true;
                    return { done: false, value: await pending };
                  },
                };
              },
            };
          },
        },
      ],
    },
  });
  rebuildChannels(engine, session);
  session.abort.abort();
  release({ kind: "decide", choice: "approve", quest: "q1" });
  await Promise.resolve();
  await Promise.resolve();
  expect(applied).toEqual([]);
});

test("script channels and engine channels broadcast, direct channels do not", async () => {
  const sent: string[] = [];
  const channels = new ChannelRegistry();
  const engine = engineOf({
    channels,
    extraChannels: [{ id: "log", send: async () => void sent.push("log") }],
    modules: { channels: () => [{ id: "chat", send: async () => void sent.push("chat") }] },
  });
  rebuildChannels(engine, { abort: new AbortController(), ids: new Set() });
  expect(channels.ids()).toEqual(["local", "log", "chat"]);
  try {
    await channels.deliver([], { questId: "cron:x", kind: "info", text: "hi" });
  } catch (error) {
    void error;
  }
  expect(sent.sort()).toEqual(["chat", "log"]);
});

test("lists the built in, extra and integration channels with their owner and run state", () => {
  const engine = engineOf({
    extraChannels: [{ id: "extra", send: async () => undefined }],
    modules: {
      channels: () => [
        { id: "chat", send: async () => undefined },
        { id: "orphan", send: async () => undefined, receive: async function* () {} },
      ],
      channelOwners: () => new Map([["chat", { owner: "chat-mod", running: false }]]),
    },
  });
  expect(channelTargets(engine)).toEqual([
    { id: "local", kind: "local", owner: null, running: true, receives: false, broadcast: false },
    { id: "extra", kind: "extra", owner: null, running: true, receives: false, broadcast: true },
    { id: "chat", kind: "integration", owner: "chat-mod", running: false, receives: false, broadcast: true },
    { id: "orphan", kind: "integration", owner: null, running: false, receives: true, broadcast: true },
  ]);
});

test("channel targets work without an integration host", () => {
  const engine = engineOf({ modules: undefined });
  expect(channelTargets(engine).map((target) => target.id)).toEqual(["local"]);
});
