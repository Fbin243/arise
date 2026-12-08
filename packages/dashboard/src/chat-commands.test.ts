import { describe, expect, test } from "bun:test";
import { conversationAgent, conversationsOf, parseChatCommand } from "./chat-commands";

describe("parseChatCommand", () => {
  test("plain text is a message", () => {
    expect(parseChatCommand("  fix the pipeline  ")).toEqual({ kind: "message", text: "fix the pipeline" });
  });

  test("a double slash sends a literal slash", () => {
    expect(parseChatCommand("//new is a command")).toEqual({ kind: "message", text: "/new is a command" });
  });

  test("new keeps the first message, including newlines", () => {
    expect(parseChatCommand("/new resolve issue 12\nwith tests")).toEqual({ kind: "new", text: "resolve issue 12\nwith tests" });
    expect(parseChatCommand("/NEW")).toEqual({ kind: "new", text: "" });
  });

  test("bare commands reject arguments", () => {
    expect(parseChatCommand("/stop")).toEqual({ kind: "stop" });
    expect(parseChatCommand("/interrupt")).toEqual({ kind: "interrupt" });
    expect(parseChatCommand("/help")).toEqual({ kind: "help" });
    expect(parseChatCommand("/stop now")).toEqual({ kind: "invalid", error: "/stop takes no arguments." });
  });

  test("agent needs exactly one id", () => {
    expect(parseChatCommand("/agent arise")).toEqual({ kind: "agent", agent: "arise" });
    expect(parseChatCommand("/agent")).toEqual({ kind: "invalid", error: "Usage: /agent <id>" });
    expect(parseChatCommand("/agent a b")).toEqual({ kind: "invalid", error: "Usage: /agent <id>" });
  });

  test("unknown commands point at help", () => {
    expect(parseChatCommand("/deploy")).toEqual({ kind: "invalid", error: "Unknown command /deploy. Type /help for the list." });
  });
});

describe("conversations", () => {
  test("conversationAgent reads a non-empty agent fact", () => {
    expect(conversationAgent({ "conversation.agent": "arise" })).toBe("arise");
    expect(conversationAgent({ "conversation.agent": "" })).toBeNull();
    expect(conversationAgent({ "conversation.agent": 1 })).toBeNull();
    expect(conversationAgent({})).toBeNull();
  });

  test("conversationsOf keeps conversations, newest first", () => {
    const quests = [
      { id: "a", facts: { "conversation.agent": "arise" }, createdAt: 1 },
      { id: "b", facts: {}, createdAt: 3 },
      { id: "c", facts: { "conversation.agent": "arise" }, createdAt: 2 },
    ];
    expect(conversationsOf(quests).map((quest) => quest.id)).toEqual(["c", "a"]);
  });
});
