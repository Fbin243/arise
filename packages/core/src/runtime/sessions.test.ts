import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime, type RuntimePort } from "@arise/sdk/ports";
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
  const llm = fakeRuntime("llm");
  const acp = fakeRuntime("acp", { activityAt: () => 333 });
  const legacyAborted: string[] = [];
  const fallback: RuntimePort = {
    abort: (id) => {
      legacyAborted.push(id);
      return Promise.resolve();
    },
    activityAt: () => 999,
  };
  const registry = new RuntimeRegistry().register(opencode).register(llm).register(acp);
  const scope = runtimeScope({ store, runtimeRegistry: registry, ports: { runtime: fallback } });
  return { store, scope, opencode, llm, acp, legacyAborted, registry, fallback };
}

test("abort goes to the runtime that owns the session, not the default one", async () => {
  const { store, scope, opencode, llm, acp, legacyAborted } = rig();
  store.agentSessions.bind("s-llm", "llm", "q");
  store.agentSessions.bind("s-acp", "acp", "q");
  await abortSession(scope, "s-llm");
  await abortSession(scope, "s-acp");
  expect({ opencode: opencode.aborted, llm: llm.aborted, acp: acp.aborted, legacy: legacyAborted }).toEqual({
    opencode: [],
    llm: ["s-llm"],
    acp: ["s-acp"],
    legacy: [],
  });
});

test("a session nobody recorded falls back to the default runtime port", async () => {
  const { scope, legacyAborted } = rig();
  await abortSession(scope, "old-session");
  expect(legacyAborted).toEqual(["old-session"]);
});

test("activity is read from the owner and is unknown for a runtime that cannot report it", () => {
  const { store, scope } = rig();
  store.agentSessions.bind("a", "acp", "q");
  store.agentSessions.bind("b", "llm", "q");
  expect(sessionActivityAt(scope, "a")).toBe(333);
  expect(sessionActivityAt(scope, "b")).toBeUndefined();
  expect(sessionActivityAt(scope, "unknown")).toBe(999);
});

test("a runtime recorded for a session but no longer registered uses the default port", async () => {
  const { store, scope, legacyAborted } = rig();
  store.agentSessions.bind("gone", "removed", "q");
  await abortSession(scope, "gone");
  expect(legacyAborted).toEqual(["gone"]);
});

test("probes ping every runtime that can be pinged and report the failures", async () => {
  const store = new Store();
  const registry = new RuntimeRegistry()
    .register(fakeRuntime("up", { ping: () => Promise.resolve() }))
    .register(fakeRuntime("down", { ping: () => Promise.reject(new Error("refused")) }))
    .register(fakeRuntime("silent"));
  const scope = runtimeScope({ store, runtimeRegistry: registry, ports: { runtime: { abort: () => Promise.resolve() } } });
  expect(await probeRuntimes(scope)).toEqual([
    { runtime: "up", ok: true, detail: "reachable" },
    { runtime: "down", ok: false, detail: "refused" },
  ]);
});

test("when no registered runtime can be pinged the default port is probed", async () => {
  const store = new Store();
  const base = { store, runtimeRegistry: new RuntimeRegistry().register(fakeRuntime("silent")) };
  const healthy = runtimeScope({ ...base, ports: { runtime: { abort: () => Promise.resolve(), ping: () => Promise.resolve() } } });
  expect(await probeRuntimes(healthy)).toEqual([{ runtime: "default", ok: true, detail: "reachable" }]);
  const none = runtimeScope({ ...base, ports: { runtime: { abort: () => Promise.resolve() } } });
  expect(await probeRuntimes(none)).toEqual([]);
});

test("a message goes to the session's owner, to the default port for unknown sessions, and fails when nobody can send", async () => {
  const sent: string[] = [];
  const store = new Store();
  const withSend = fakeRuntime("chat", {
    send: (id: string, text: string) => {
      sent.push(`chat:${id}:${text}`);
      return Promise.resolve();
    },
  });
  const registry = new RuntimeRegistry().register(withSend).register(fakeRuntime("mute"));
  const fallback: RuntimePort = {
    abort: () => Promise.resolve(),
    send: (id, text) => {
      sent.push(`default:${id}:${text}`);
      return Promise.resolve();
    },
  };
  const scope = runtimeScope({ store, runtimeRegistry: registry, ports: { runtime: fallback } });
  store.agentSessions.bind("a", "chat", "q");
  store.agentSessions.bind("b", "mute", "q");
  await sendToSession(scope, "a", "hi");
  await sendToSession(scope, "unknown", "yo");
  await expect(sendToSession(scope, "b", "x")).rejects.toThrow("cannot send");
  const bare = runtimeScope({ store, runtimeRegistry: registry, ports: { runtime: { abort: () => Promise.resolve() } } });
  await expect(sendToSession(bare, "unknown", "x")).rejects.toThrow("cannot send");
  expect(sent).toEqual(["chat:a:hi", "default:unknown:yo"]);
});
