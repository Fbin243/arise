import { describe, expect, test } from "bun:test";
import { awaitingReply, conversationEntries } from "./conversation-thread";

const done = { status: "success", detail: "short reply", outputFile: null };

describe("conversationEntries", () => {
  test("opens with the prompt and the first reply, then the chat", () => {
    const entries = conversationEntries("hi", done, undefined, [
      { id: "1", kind: "chat.user", text: "again?" },
      { id: "2", kind: "chat.reply", text: "**sure**" },
      { id: "3", kind: "chat.error", text: "boom" },
      { id: "4", kind: "chat.applied", text: "applied" },
    ]);
    expect(entries.map((entry) => [entry.side, entry.text, entry.markdown])).toEqual([
      ["user", "hi", false],
      ["agent", "short reply", true],
      ["user", "again?", false],
      ["agent", "**sure**", true],
      ["error", "boom", false],
      ["system", "applied", false],
    ]);
  });

  test("prefers the full output file over the truncated detail", () => {
    const step = { status: "success", detail: "trunc", outputFile: { reference: "out.md", chars: 9000 } };
    expect(conversationEntries("hi", step, "full text", [])[1]?.text).toBe("full text");
    expect(conversationEntries("hi", step, undefined, [])[1]?.text).toBe("trunc");
  });

  test("shows no reply while the agent works and an error when it fails", () => {
    expect(conversationEntries("hi", { status: "running", detail: null, outputFile: null }, undefined, [])).toHaveLength(1);
    expect(conversationEntries("hi", undefined, undefined, [])).toHaveLength(1);
    expect(conversationEntries("hi", { status: "success", detail: null, outputFile: null }, undefined, [])).toHaveLength(1);
    const failed = conversationEntries("hi", { status: "timeout", detail: null, outputFile: null }, undefined, []);
    expect(failed[1]).toEqual({ id: "opening-reply", side: "error", text: "The agent stopped (timeout).", markdown: false });
    expect(conversationEntries("hi", { status: "fail", detail: "no model", outputFile: null }, undefined, [])[1]?.text).toBe("no model");
  });
});

describe("awaitingReply", () => {
  test("waits for the first reply and for an unanswered message", () => {
    expect(awaitingReply(undefined, [], false)).toBe(true);
    expect(awaitingReply({ ...done, status: "running" }, [], false)).toBe(true);
    expect(awaitingReply(done, [], false)).toBe(false);
    expect(awaitingReply(done, [{ id: "1", kind: "chat.user", text: "?" }], false)).toBe(true);
    expect(awaitingReply(done, [{ id: "1", kind: "chat.reply", text: "!" }], false)).toBe(false);
  });

  test("never waits once the session is closed", () => {
    expect(awaitingReply(undefined, [{ id: "1", kind: "chat.user", text: "?" }], true)).toBe(false);
  });
});
