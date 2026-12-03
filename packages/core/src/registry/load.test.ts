import { expect, test } from "bun:test";
import { enabledValues, loadRegistriesUnchecked, parseFrontmatter, standardLayers } from "./load.js";
import { tree } from "../test-support.js";

test("splits frontmatter from the body", () => {
  expect(parseFrontmatter("---\nid: a\n---\nBody text\n")).toEqual({ meta: { id: "a" }, body: "Body text" });
  expect(parseFrontmatter("no frontmatter")).toEqual({ meta: {}, body: "no frontmatter" });
});

test("orders layers defaults, modules, user then project", () => {
  const layers = standardLayers("/home", "/proj", "/defaults", [{ dir: "/mod", source: "builtin" }]);
  expect(layers.map((l) => [l.dir, l.source])).toEqual([
    ["/defaults", "builtin"],
    ["/mod", "builtin"],
    ["/home", "user"],
    ["/proj/.arise", "project"],
  ]);
  expect(standardLayers(null, null, "/defaults")).toHaveLength(1);
});

test("loads current entries without a marker and excludes disabled entries", () => {
  const home = tree({
    "agents/a.yaml": "model: p/m\npermissions: { workspace: read }\n",
    "pipelines/p.yaml": "steps:\n  - { id: s, uses: agent, with: { agent: a, checkpoint: save } }\n",
    "pipelines/off.yaml": "enabled: false\nsteps:\n  - { id: s, uses: script }\n",
  });
  const loaded = loadRegistriesUnchecked(standardLayers(home, null, "/nonexistent"));
  expect(loaded.problems).toEqual([]);
  expect(loaded.registries.pipelines.get("p")?.value.steps[0]?.with).toMatchObject({ agent: "a", checkpoint: "save" });
  expect(enabledValues(loaded.registries.pipelines).map((p) => p.id)).toEqual(["p"]);
});

test("filters editor artifacts only in watched home directories", () => {
  const home = tree({ "agents/.internal.yaml": "model: p/m\n", "watchers/.draft.yaml": "[" });
  const project = tree({ ".arise/watchers/.internal.yaml": "run: poll.sh\nevery: 30s\n" });
  const loaded = loadRegistriesUnchecked(standardLayers(home, project, "/nonexistent"));
  expect(loaded.problems).toEqual([]);
  expect(loaded.registries.agents.get(".internal")?.value.model).toBe("p/m");
  expect(loaded.registries.watchers.get(".internal")?.source).toBe("project");
  expect(loaded.registries.watchers.has(".draft")).toBe(false);
});

test("reports mapping errors and id mismatches regardless of marker", () => {
  const badCfg = tree({ "config.yaml": ":\n", "agents/a.yaml": "model: p/m\n" });
  const loaded = loadRegistriesUnchecked(standardLayers(badCfg, null, "/nonexistent"));
  expect(loaded.registries.agents.get("a")?.value.model).toBe("p/m");
  const list = tree({ "agents/a.yaml": "- not a map\n" });
  expect(loadRegistriesUnchecked(standardLayers(list, null, "/nonexistent")).problems.join("\n")).toContain("mapping");
  const current = tree({ "config.yaml": "configVersion: 1\n", "agents/a.yaml": "id: other\nmodel: p/m\n" });
  expect(loadRegistriesUnchecked(standardLayers(current, null, "/nonexistent")).problems.join("\n")).toContain("must match the file name");
  const pack = tree({ "arise-pack.yaml": "arise: 1\n", "agents/a.yaml": "model: p/m\n" });
  expect(loadRegistriesUnchecked(standardLayers(pack, null, "/nonexistent")).registries.agents.get("a")?.value.model).toBe("p/m");
  const unmarked = tree({ "agents/a.yaml": "id: other\nmodel: p/m\n" });
  expect(loadRegistriesUnchecked(standardLayers(unmarked, null, "/nonexistent")).problems.join("\n")).toContain("must match");
  const unsupported = tree({ "agents/a.yaml": "model: p/m\naccess: read-only\n" });
  expect(loadRegistriesUnchecked(standardLayers(unsupported, null, "/nonexistent")).problems.join("\n")).toContain("use permissions");
});
