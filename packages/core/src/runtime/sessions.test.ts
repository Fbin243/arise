import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { Store } from "../store/index.js";
import { RuntimeRegistry } from "./registry.js";
import { abortSession, probeRuntimes, runtimeScope, sendToSession, sessionActivityAt } from "./sessions.js";

interface Probe extends AgentRuntime {
  aborted: string[];
}

interface Extras {
  activityAt?: (s: string) => number | undefined;
  ping?: () => Promise<void>;
  send?: (id: string, text: string) => Promise<void>;
}

function fakeRuntime(id: string, extra: Extras = {}): Probe {
  const aborted: string[] = [];
  return {
    id,
    capabilities: FULL_RUNTIME_CAPS,
    async *start() {},
    abort: (sessionId) => {
      aborted.push(sessionId);
      return Promise.resolve();
    },
    aborted,
    ...extra,
  };
}

function rig() {
  const store = new Store();
  const opencode = fakeRuntime("opencode", { activityAt: () => 111 });
  const custom = fakeRuntime("custom");
  const other = fakeRuntime("other", { activityAt: () => 333 });
  const registry = new RuntimeRegistry().register(opencode).register(custom).register(other);
  const scope = runtimeScope({ store, runtimeRegistry: registry });
  return { store, scope, opencode, custom, other, registry };
}

test("abort goes to the runtime that owns the session, not the default one", async () => {
  const { store, scope, opencode, custom, other } = rig();
  store.agentSessions.bind("s-custom", "custom", "q");
  store.agentSessions.bind("s-other", "other", "q");
  await abortSession(scope, "s-custom");
  await abortSession(scope, "s-other");
  expect({ opencode: opencode.aborted, custom: custom.aborted, other: other.aborted }).toEqual({
    opencode: [],
    custom: ["s-custom"],
    other: ["s-other"],
  });
});

test("a session nobody recorded does not reach an unrelated runtime", async () => {
  const { scope, opencode } = rig();
  await abortSession(scope, "old-session");
  expect(opencode.aborted).toEqual([]);
});

test("activity is read from the owner and is unknown for a runtime that cannot report it", () => {
  const { store, scope } = rig();
  store.agentSessions.bind("a", "other", "q");
  store.agentSessions.bind("b", "custom", "q");
  expect(sessionActivityAt(scope, "a")).toBe(333);
  expect(sessionActivityAt(scope, "b")).toBeUndefined();
  expect(sessionActivityAt(scope, "unknown")).toBeUndefined();
});

test("a runtime recorded for a session but no longer registered is not routed elsewhere", async () => {
  const { store, scope, opencode } = rig();
  store.agentSessions.bind("gone", "removed", "q");
  await abortSession(scope, "gone");
  expect(opencode.aborted).toEqual([]);
});

test("probes ping every runtime that can be pinged and report the failures", async () => {
  const store = new Store();
  const registry = new RuntimeRegistry()
    .register(fakeRuntime("up", { ping: () => Promise.resolve() }))
    .register(fakeRuntime("down", { ping: () => Promise.reject(new Error("refused")) }))
    .register(fakeRuntime("silent"));
  const scope = runtimeScope({ store, runtimeRegistry: registry });
  expect(await probeRuntimes(scope)).toEqual([
    { runtime: "up", ok: true, detail: "reachable" },
    { runtime: "down", ok: false, detail: "refused" },
  ]);
});

test("when no registered runtime can be pinged no probe is made", async () => {
  const store = new Store();
  const base = { store, runtimeRegistry: new RuntimeRegistry().register(fakeRuntime("silent")) };
  const none = runtimeScope(base);
  expect(await probeRuntimes(none)).toEqual([]);
});

test("a message goes only to the session's owner and fails when nobody can send", async () => {
  const sent: string[] = [];
  const store = new Store();
  const withSend = fakeRuntime("chat", {
    send: (id: string, text: string) => {
      sent.push(`chat:${id}:${text}`);
      return Promise.resolve();
    },
  });
  const registry = new RuntimeRegistry().register(withSend).register(fakeRuntime("mute"));
  const scope = runtimeScope({ store, runtimeRegistry: registry });
  store.agentSessions.bind("a", "chat", "q");
  store.agentSessions.bind("b", "mute", "q");
  await sendToSession(scope, "a", "hi");
  await expect(sendToSession(scope, "unknown", "yo")).rejects.toThrow("cannot send");
  await expect(sendToSession(scope, "b", "x")).rejects.toThrow("cannot send");
  expect(sent).toEqual(["chat:a:hi"]);
});
