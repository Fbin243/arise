import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tree } from "../test-support.js";
import { directoryProblem, isRegistryYaml, unsupportedDirectories } from "./directories.js";

test("registry filenames exclude editor artifacts and nested paths", () => {
  for (const name of ["hello.yaml", "some.action.yml"]) expect(isRegistryYaml(name)).toBe(true);
  for (const name of [".tmp.yaml", "#hello.yaml", "~hello.yml", "hello.yaml~", "hello.yml.swp", "x/y.yaml", "readme.txt"]) {
    expect(isRegistryYaml(name)).toBe(false);
  }
});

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
