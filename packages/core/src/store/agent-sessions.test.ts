import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("a session remembers the runtime that owns it", () => {
  const store = new Store();
  store.agentSessions.bind("s1", "opencode", "q1");
  store.agentSessions.bind("s2", "custom", "q1");
  expect(store.agentSessions.runtimeOf("s1")).toBe("opencode");
  expect(store.agentSessions.runtimeOf("missing")).toBeUndefined();
  expect(store.agentSessions.ofQuest("q1").map((s) => s.sessionId)).toEqual(["s1", "s2"]);
  store.close();
});

test("binding a session again moves it to the new runtime", () => {
  const store = new Store();
  store.agentSessions.bind("s1", "opencode", "q1");
  store.agentSessions.bind("s1", "custom", "q1");
  expect(store.agentSessions.runtimeOf("s1")).toBe("custom");
  expect(store.agentSessions.ofQuest("q1")).toHaveLength(1);
  store.close();
});
