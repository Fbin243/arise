import { expect, test } from "bun:test";
import { ChannelRegistry, consumeChannel } from "./channels.js";

test("routes send by channel id and rejects unknown ids", async () => {
  const sent: string[] = [];
  const registry = new ChannelRegistry();
  registry.register({
    id: "team",
    send: async (message) => {
      sent.push(message.text);
    },
  });
  await registry.send("team", { questId: "q", kind: "info", text: "hi" });
  await expect(registry.send("missing", { questId: "q", kind: "info", text: "x" })).rejects.toThrow("unknown channel missing");
  expect(sent).toEqual(["hi"]);
  await registry.deliver(["team"], { questId: "q", kind: "info", text: "again" });
  expect(sent).toEqual(["hi", "again"]);
});

test("broadcasts to opted-in channels only and survives a failing channel", async () => {
  const sent: string[] = [];
  const registry = new ChannelRegistry();
  registry.register({ id: "direct", send: async () => void sent.push("direct") });
  registry.register({ id: "all", send: async () => void sent.push("all") }, true);
  registry.register({ id: "broken", send: () => Promise.reject(new Error("down")) }, true);
  registry.register({ id: "errors", send: async () => void sent.push("errors") }, (message) => message.kind === "failed");
  await registry.deliver([], { questId: "q", kind: "info", text: "x" });
  expect(sent).toEqual(["all"]);
  await registry.deliver([], { questId: "q", kind: "failed", text: "x" });
  expect(sent).toEqual(["all", "all", "errors"]);
  expect(registry.list().map((c) => c.id)).toEqual(["direct", "all", "broken", "errors"]);
});

test("consumes receive signals from a channel", async () => {
  const channel = { id: "log", send: async () => undefined };
  const received: string[] = [];
  const live = {
    id: "inbox",
    send: async () => undefined,
    async *receive() {
      yield { kind: "decide" as const, choice: "approve" };
    },
  };
  await consumeChannel(live, async (signal) => {
    if (signal.kind === "decide") received.push(signal.choice);
  });
  expect(received).toEqual(["approve"]);
  await consumeChannel(channel, async () => {
    throw new Error("no receive");
  });
});

test("replace drops stale ids and keeps the same registry", async () => {
  const registry = new ChannelRegistry();
  const sent: string[] = [];
  registry.register({
    id: "old",
    send: async () => {
      sent.push("old");
    },
  });
  registry.replace([
    {
      id: "team",
      send: async (message) => {
        sent.push(message.text);
      },
    },
    { channel: { id: "entry", send: async () => undefined }, broadcast: true },
  ]);
  expect(registry.get("old")).toBeUndefined();
  expect(registry.ids()).toEqual(["team", "entry"]);
  await registry.send("team", { questId: "q", kind: "info", text: "hi" });
  expect(sent).toEqual(["hi"]);
});

test("stops consuming after abort", async () => {
  const abort = new AbortController();
  const seen: string[] = [];
  const live = {
    id: "inbox",
    send: async () => undefined,
    async *receive() {
      yield { kind: "decide" as const, choice: "one", quest: "q" };
      abort.abort();
      yield { kind: "decide" as const, choice: "two", quest: "q" };
    },
  };
  await consumeChannel(
    live,
    async (signal) => {
      if (signal.kind === "decide") seen.push(signal.choice);
    },
    abort.signal,
  );
  expect(seen).toEqual(["one"]);
});
