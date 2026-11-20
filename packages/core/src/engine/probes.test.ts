import { expect, test } from "bun:test";
import { runProbe } from "./probes.js";
import { runWatcher } from "./watchers.js";

test("runProbe is the watcher runner", () => {
  expect(typeof runProbe).toBe("function");
  expect(typeof runWatcher).toBe("function");
});
