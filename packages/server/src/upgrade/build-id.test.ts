import { expect, test } from "bun:test";
import { SOURCE_BUILD, computeBuildId } from "./build-id.js";

test("build ids are deterministic and depend on version and assets", () => {
  expect(computeBuildId("1.2.3", "abc")).toBe(computeBuildId("1.2.3", "abc"));
  expect(computeBuildId("1.2.3", "abc")).toMatch(/^[0-9a-f]{16}$/);
  expect(computeBuildId("1.2.4", "abc")).not.toBe(computeBuildId("1.2.3", "abc"));
  expect(computeBuildId("1.2.3", "abd")).not.toBe(computeBuildId("1.2.3", "abc"));
  expect(SOURCE_BUILD).toBe("source");
});
