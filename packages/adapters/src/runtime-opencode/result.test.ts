import { expect, test } from "bun:test";
import { terminalResult } from "./result.js";

const decision = '{"approved":false,"feedback":"fix remaining issues"}';
const user = { id: "current", type: "user", content: [] };
const final = {
  id: "answer",
  type: "assistant",
  time: { created: 3, completed: 4 },
  finish: "stop",
  content: [{ type: "text", text: decision, native: { phase: "final_answer" } }],
};

test("selects the completed response to this prompt, excluding commentary and earlier decisions", () => {
  expect(
    terminalResult(
      [
        { ...final, id: "old", content: [{ type: "text", text: '{"approved":true}' }] },
        user,
        {
          ...final,
          id: "progress",
          finish: "tool-calls",
          content: [{ type: "text", text: "I’m running the checks.", native: { phase: "commentary" } }],
        },
        { ...final, content: [{ type: "text", text: "Still checking.", native: { phase: "commentary" } }, ...final.content] },
      ],
      "current",
    ),
  ).toEqual({ messageId: "answer", text: decision });
});

test("terminal text without provider phases uses the completed canonical assistant message, not streaming text", () => {
  expect(terminalResult([user, { ...final, content: [{ type: "text", text: decision }] }], "current").text).toBe(decision);
});

test("unrelated, interrupted, truncated, unfinished and ambiguous responses cannot become results", () => {
  for (const messages of [
    [final],
    [user],
    [user, { ...final, finish: "error" }],
    [user, { ...final, finish: "length" }],
    [user, { ...final, time: { created: 3 } }],
    [user, final, { id: "another", type: "user" }],
    [user, { ...final, content: [{ type: "text", text: "progress", native: { phase: "commentary" } }] }],
    [user, { ...final, content: [{ type: "text", text: decision, native: { phase: "unknown" } }] }],
    [user, final, { ...final, id: "later", finish: "tool-calls" }],
  ]) {
    expect(() => terminalResult(messages, "current")).toThrow();
  }
});
