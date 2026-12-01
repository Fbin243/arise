import { expect, test } from "bun:test";
import { Store } from "./index.js";
import { openDb } from "./db.js";
import { AgentSessionsRepo } from "./agent-sessions.js";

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

test("session ownership uses an indexed single-row lookup instead of enumerating related sessions", () => {
  const db = openDb(":memory:");
  const sessions = new AgentSessionsRepo(db);
  try {
    db.raw.transaction(() => {
      for (let index = 0; index < 10000; index++) sessions.bind(`other-${index}`, "fixture", "owner");
      sessions.bind("target-session", "fixture", "owner");
    })();
    expect(sessions.owns("target-session", "owner")).toBe(true);
    expect(sessions.owns("target-session", "different")).toBe(false);
    expect(sessions.owns("missing", "owner")).toBe(false);
    const plan = db.raw
      .query<{ detail: string }, [string, string]>(
        "EXPLAIN QUERY PLAN SELECT session_id FROM agent_sessions WHERE session_id = ? AND quest_id = ? LIMIT 1",
      )
      .all("target-session", "owner");
    expect(plan.every((row) => /SEARCH.*INDEX/.test(row.detail))).toBe(true);
    expect(plan.some((row) => /SCAN|TEMP B-TREE/.test(row.detail))).toBe(false);
  } finally {
    db.close();
  }
});
