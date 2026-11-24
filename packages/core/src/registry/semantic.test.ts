import { expect, test } from "bun:test";
import { ActionRegistry } from "../actions/registry.js";
import { tree } from "../test-support.js";
import { loadRegistriesUnchecked, standardLayers } from "./load.js";
import { locateProblems } from "./semantic.js";
import { validateRegistries } from "./validate.js";

test("attaches file and line to semantic registry problems", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml": "steps:\n  - { id: a, uses: agent, with: { agent: missing } }\n",
  });
  const { registries } = loadRegistriesUnchecked(standardLayers(home, null, "/nonexistent"));
  const located = locateProblems(validateRegistries(registries, new ActionRegistry().sets()), registries);
  expect(located.some((p) => p.file.includes("pipelines/p.yaml") && p.message.includes("unknown agent"))).toBe(true);
  expect(locateProblems(["totally unstructured"], registries)[0]).toMatchObject({
    file: "",
    line: 0,
    col: 0,
    message: "totally unstructured",
  });
  const withHit = locateProblems(['pipeline p step a: with agent: unknown agent "missing"'], registries);
  expect(withHit[0]?.path).toContain("with");
});
