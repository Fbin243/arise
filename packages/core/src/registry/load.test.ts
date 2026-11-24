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

test("loads acp runtime files from runtimes/", () => {
  const home = tree({ "config.yaml": "configVersion: 2\n", "runtimes/echo.yaml": "command: echo-agent\nargs: [--acp]\n" });
  const loaded = loadRegistriesUnchecked(standardLayers(home, null, "/nonexistent"));
  expect(loaded.registries.runtimes.get("echo")?.value).toMatchObject({
    protocol: "acp",
    command: "echo-agent",
    args: ["--acp"],
    capabilities: { conversation: true, abort: true },
  });
});

test("loads entries, lets later layers win and reports deprecated config", () => {
  const home = tree({
    "agents/a.yaml": "model: p/m\naccess: read-only\n",
    "pipelines/p.yaml": "steps:\n  - { id: s, kind: agent, bot: a, commit: save }\n",
    "pipelines/off.yaml": "enabled: false\nsteps:\n  - { id: s, uses: script }\n",
  });
  const loaded = loadRegistriesUnchecked(standardLayers(home, null, "/nonexistent"));
  expect(loaded.problems).toEqual([]);
  expect(loaded.deprecations.join("\n")).toContain("access: read-only is deprecated");
  expect(loaded.deprecations.join("\n")).toContain("commit is deprecated, use checkpoint");
  expect(loaded.registries.pipelines.get("p")?.value.steps[0]?.with).toMatchObject({ agent: "a", checkpoint: "save" });
  expect(enabledValues(loaded.registries.pipelines).map((p) => p.id)).toEqual(["p"]);
});

test("layerVersion, mapping errors and v2 id mismatches", () => {
  const badCfg = tree({ "config.yaml": ":\n", "agents/a.yaml": "model: p/m\n" });
  const loaded = loadRegistriesUnchecked(standardLayers(badCfg, null, "/nonexistent"));
  expect(loaded.registries.agents.get("a")?.value.model).toBe("p/m");
  const list = tree({ "agents/a.yaml": "- not a map\n" });
  expect(loadRegistriesUnchecked(standardLayers(list, null, "/nonexistent")).problems.join("\n")).toContain("mapping");
  const v2 = tree({ "config.yaml": "configVersion: 2\n", "agents/a.yaml": "id: other\nmodel: p/m\n" });
  expect(loadRegistriesUnchecked(standardLayers(v2, null, "/nonexistent")).problems.join("\n")).toContain("must match the file name");
  const pack = tree({ "arise-pack.yaml": "arise: 2\n", "agents/a.yaml": "model: p/m\n" });
  expect(loadRegistriesUnchecked(standardLayers(pack, null, "/nonexistent")).registries.agents.get("a")?.value.model).toBe("p/m");
});
