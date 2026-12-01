import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import type { Agent } from "../registry/schemas/agent.js";
import { Store } from "../store/index.js";
import { conversationSession, rememberConversation } from "./conversation-policy.js";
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

test("explicit names isolate conversations, share across steps and never overwrite step state or the default", () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const repo = store.repos.add("/repo", "repo");
  const quest = life.createQuest(repo, "first", "p");
  const other = life.createQuest(repo, "second", "p");
  const d = { store, life, config: parseConfig("") } as EngineDeps;
  store.stepState.setState(quest, "review", "running");
  rememberConversation(d, quest, writer, { name: undefined, sessionId: "default" });
  rememberConversation(d, quest, writer, { name: "review", sessionId: "one", step: "write" });
  rememberConversation(d, quest, writer, { name: "analysis", sessionId: "two", step: "review" });
  expect(conversationSession(d, quest, writer, "review")).toBe("one");
  expect(conversationSession(d, quest, writer, "analysis")).toBe("two");
  expect(conversationSession(d, quest, writer, undefined)).toBe("default");
  expect(conversationSession(d, other, writer, "review")).toBeUndefined();
  expect(store.stepState.state(quest, "review")).toBe("running");
  expect(store.stepState.sessions(quest)).toContainEqual({ name: "review", sessionId: "one", step: "write", agent: "w" });
  store.stepState.clearSessions(quest);
  expect(conversationSession(d, quest, writer, "review")).toBeUndefined();
  expect(conversationSession(d, quest, writer, undefined)).toBe("default");
  store.close();
});
