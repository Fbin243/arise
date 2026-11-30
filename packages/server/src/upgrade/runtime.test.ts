import { expect, test } from "bun:test";
import { processIdentity } from "./runtime.js";

test("the process identity is stable for the life of the process", () => {
  const first = processIdentity();
  expect(processIdentity()).toBe(first);
  expect(first.installation.kind).toBe("source");
  expect(first.installation.canApply).toBe(false);
  expect(first.bootId.length).toBeGreaterThan(8);
});
