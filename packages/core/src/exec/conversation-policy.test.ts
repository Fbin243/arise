import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import type { Agent } from "../registry/schemas/agent.js";
import { Store } from "../store/index.js";
import { FRESH_SESSION, claimConversation, conversationSession, releaseConversation, rememberConversation } from "./conversation-policy.js";
import type { EngineDeps } from "./deps.js";

const writer: Agent = {
  id: "w",
  role: "",
  model: "m",
  runtime: "opencode",
  runtimeOptions: { opencode: { tools: {} } },
  guardrails: [],
  deliver: [],
  description: "",
  permissions: { workspace: "write", shell: [] },
  system: "",
  aliases: [],
  fallbackModels: [],
  skills: [],
  mcps: [],
  enabled: true,
};

test("reuses a named session and the write-agent quest session", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = { store, life, config: parseConfig("") } as EngineDeps;
  rememberConversation(d, questId, writer, { name: "chat", sessionId: "s1" });
  expect(conversationSession(d, questId, writer, "chat")).toBe("s1");
  rememberConversation(d, questId, writer, { name: undefined, sessionId: "s2" });
  expect(conversationSession(d, questId, writer, undefined)).toBe("s2");
});

test("reuses one session per read agent, never remembers a fresh one, and claims a session once", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const d = { store, life, config: parseConfig("") } as EngineDeps;
  const reader: Agent = { ...writer, id: "r", permissions: { workspace: "read", shell: [] } };
  expect(conversationSession(d, questId, reader, undefined)).toBeUndefined();
  rememberConversation(d, questId, reader, { name: undefined, sessionId: "r1" });
  expect(conversationSession(d, questId, reader, undefined)).toBe("r1");
  rememberConversation(d, questId, reader, { name: FRESH_SESSION, sessionId: "r2" });
  expect(conversationSession(d, questId, reader, FRESH_SESSION)).toBeUndefined();
  expect(conversationSession(d, questId, reader, undefined)).toBe("r1");
  rememberConversation(d, questId, writer, { name: FRESH_SESSION, sessionId: "w9" });
  expect(store.quests.must(questId).session_id).toBeNull();
  expect(claimConversation(d, "r1")).toBe("r1");
  expect(claimConversation(d, "r1")).toBeUndefined();
  releaseConversation(d, "r1");
  expect(claimConversation(d, "r1")).toBe("r1");
  expect(claimConversation(d, undefined)).toBeUndefined();
});
