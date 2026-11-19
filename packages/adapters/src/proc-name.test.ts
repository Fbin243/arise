import { expect, test } from "bun:test";
import { procId, procName } from "./proc-name.js";

test("names processes with the arise prefix", () => {
  expect(procName("daemon")).toBe("arise-daemon");
  expect(procName("script", "gitlab-watch")).toBe("arise-script:gitlab-watch");
  expect(procName("tool", "a b/c")).toBe("arise-tool:a-b-c");
  expect(procName("mcp", "///")).toBe("arise-mcp");
});

test("limits the id length", () => {
  expect(procName("script", "x".repeat(200)).length).toBe("arise-script:".length + 48);
});

test("derives an id from a path", () => {
  expect(procId("/home/u/.arise/scripts/gitlab-watch.ts")).toBe("gitlab-watch");
  expect(procId("kubectl")).toBe("kubectl");
});
