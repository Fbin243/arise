import { expect, test } from "bun:test";
import { formatMessage, notifyLabel } from "./channel-format.js";

test("labels known kinds and falls back to the kind string", () => {
  expect(notifyLabel({ kind: "info" }, "en")).toBe("Info");
  expect(notifyLabel({ kind: "info", title: "Hello" }, "en")).toBe("Hello");
  expect(notifyLabel({ kind: "custom.alert" }, "en")).toBe("custom.alert");
  expect(formatMessage({ questId: "abcdefghij", kind: "info", text: "hi" }, "en")).toBe("[abcdefgh] Info\nhi");
});

test("labels completion events and keeps cleared as display vocabulary", () => {
  expect(notifyLabel({ kind: "quest.completed" }, "en")).toBe("Quest cleared");
  expect(notifyLabel({ kind: "cleared" }, "vi")).toBe("Quest cleared");
});
