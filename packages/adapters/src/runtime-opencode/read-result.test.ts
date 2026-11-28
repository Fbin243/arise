import { expect, test } from "bun:test";
import { readResult } from "./read-result.js";

const user = { id: "prompt", type: "user", content: [] };
const answer = {
  id: "answer",
  type: "assistant",
  finish: "stop",
  time: { created: 1, completed: 2 },
  content: [{ type: "text", text: '{"approved":false}' }],
};

test("reads the current canonical answer without touching history when the prompt remains in context", async () => {
  let reads = 0;
  const host = {
    sessions: { context: async () => [user, answer] },
    message: {
      list: async () => {
        reads++;
        return { data: [], cursor: {} };
      },
    },
  };
  expect(await readResult(host, "session", "prompt")).toEqual({ messageId: "answer", text: '{"approved":false}' });
  expect(reads).toBe(0);
});

test("resynchronizes compacted context with ordered, cursor-only history pages", async () => {
  const calls: unknown[] = [];
  const host = {
    sessions: { context: async () => [answer] },
    message: {
      list: async (input: { cursor?: string }) => {
        calls.push(input);
        return input.cursor === undefined ? { data: [user], cursor: { next: "next" } } : { data: [answer], cursor: {} };
      },
    },
  };
  expect((await readResult(host, "session", "prompt")).text).toBe('{"approved":false}');
  expect(calls).toEqual([
    { sessionID: "session", limit: 200, order: "asc" },
    { sessionID: "session", limit: 200, cursor: "next" },
  ]);
});

test("does not salvage incomplete answers or repeat unbounded history reads", async () => {
  const context = { sessions: { context: async () => [user] } };
  await expect(
    readResult(
      {
        ...context,
        message: {
          list: async () => {
            throw new Error("must not read");
          },
        },
      },
      "s",
      "prompt",
    ),
  ).rejects.toThrow("completed terminal");
  const host = {
    sessions: { context: async () => [] },
    message: { list: async () => ({ data: [], cursor: { next: "same" } }) },
  };
  await expect(readResult(host, "s", "prompt")).rejects.toThrow("repeated a cursor");
  let pages = 0;
  await expect(
    readResult({ ...host, message: { list: async () => ({ data: [], cursor: { next: String(pages++) } }) } }, "s", "prompt"),
  ).rejects.toThrow("pagination limit");
  expect(pages).toBe(100);
});
