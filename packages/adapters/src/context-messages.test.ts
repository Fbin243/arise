import { expect, test } from "bun:test";
import { contextMessages } from "./context-messages.js";

test("narrows messages, text parts and errors without erasing types", () => {
  expect(
    contextMessages([
      { type: "assistant", content: [{ type: "text", text: "done" }, null, { type: "tool" }], error: { message: "failed" } },
    ]),
  ).toEqual([
    {
      type: "assistant",
      content: [
        { type: "text", text: "done" },
        { type: "tool", text: "" },
      ],
      error: "failed",
    },
  ]);
  expect(contextMessages([{ type: "user" }])).toEqual([{ type: "user", content: [], error: undefined }]);
  expect(() => contextMessages({})).toThrow("expected messages");
  expect(() => contextMessages([null])).toThrow("invalid session context message");
});
