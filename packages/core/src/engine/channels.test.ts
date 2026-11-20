import { expect, test } from "bun:test";
import { ChannelRegistry, consumeChannel, notifierChannel } from "./channels.js";

test("routes send by channel id and falls back to the notifier adapter", async () => {
  const sent: string[] = [];
  const fallback: string[] = [];
  const registry = new ChannelRegistry({
    notify: async (e) => {
      fallback.push(e.deliver?.join(",") ?? e.text);
    },
  });
  registry.register({
    id: "team",
    send: async (message) => {
      sent.push(message.text);
    },
  });
  await registry.send("team", { questId: "q", kind: "info", text: "hi" });
  await registry.send("missing", { questId: "q", kind: "info", text: "x" });
  expect(sent).toEqual(["hi"]);
  expect(fallback).toEqual(["missing"]);
  await registry.deliver(["team"], { questId: "q", kind: "info", text: "again" });
  expect(sent).toEqual(["hi", "again"]);
});

test("consumes receive signals from a channel", async () => {
  const channel = notifierChannel("log", { notify: async () => undefined });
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
  ]);
  expect(registry.get("old")).toBeUndefined();
  expect(registry.ids()).toEqual(["team"]);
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
