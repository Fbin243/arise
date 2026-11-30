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
