import { expect, test } from "bun:test";
import { repoRuntime } from "./engine-exec.js";

test("repoRuntime is the engine helper for quest executors", () => {
  expect(typeof repoRuntime).toBe("function");
});
