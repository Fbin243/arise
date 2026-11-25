import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tree } from "../test-support.js";
import { directoryProblem, unsupportedDirectories } from "./directories.js";

test("unsupported directories have current-name hints, including empty folders", () => {
  const root = tree({ "bots/a.yaml": "model: p/m\n" });
  mkdirSync(join(root, "notifiers"));
  expect(unsupportedDirectories(root).map((p) => p.message)).toEqual([
    "unsupported directory, use agents/",
    "unsupported directory, use channels/",
  ]);
  expect(directoryProblem(join(root, "agents"))).toBeUndefined();
  expect(unsupportedDirectories(tree({ bots: "not a directory" }))).toEqual([]);
});
