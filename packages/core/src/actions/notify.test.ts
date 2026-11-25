import { expect, test } from "bun:test";
import { notifyAction } from "./notify.js";

test("channel.send is parallel-safe and defaults kind to info", () => {
  expect(notifyAction.id).toBe("channel.send");
  expect(notifyAction.parallelSafe({}, { agent: () => undefined })).toBe(true);
  expect(notifyAction.options.parse({ message: "hi" })).toHaveProperty("kind", "info");
});
