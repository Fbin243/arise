import { expect, test } from "bun:test";
import { caps, defineCapability } from "./caps.js";

test("ships the named capabilities", () => {
  expect(defineCapability<{ n: number }>("demo").id).toBe("demo");
  expect(Object.values(caps).map((c) => c.id)).toEqual([
    "agents",
    "events",
    "human",
    "channels",
    "scripts",
    "repo",
    "shell",
    "pipelines",
    "facts",
    "env",
  ]);
});
