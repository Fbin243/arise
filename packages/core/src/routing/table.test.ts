import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { ConfigSchema } from "../registry/schemas/config.js";
import { routeTable, routeTableProblems, routeTableWarnings } from "./table.js";

test("route tables expose enabled targets and validate static references", () => {
  const home = tree({
    "pipelines/p.yaml": "steps: [{id: s, uses: script, with: {shell: ok}}]",
    "pipelines/off.yaml": "enabled: false\nsteps: [{id: s, uses: script, with: {shell: ok}}]",
    "channels/c.yaml": "send: c.py\npipeline: p",
    "channels/bad.yaml": "send: c.py\npipeline: missing",
    "channels/no.yaml": "send: c.py",
    "channels/off.yaml": "send: c.py\npipeline: p\nenabled: false",
  });
  const registries = loadRegistries(standardLayers(home, null, "/nonexistent"));
  const config = ConfigSchema.parse({ routes: [{ pipeline: "p" }, { id: "bad", pipeline: "off" }, { route: "r.py" }, { else: "reject" }] });
  const table = routeTable(config, registries);
  expect([...table.pipelines]).toEqual(["p"]);
  expect([...table.channels.keys()].sort()).toEqual(["bad", "c"]);
  expect(routeTableProblems(table)).toEqual([
    'channel bad: unknown or disabled pipeline "missing"',
    'route bad: unknown or disabled pipeline "off"',
  ]);
  expect(routeTableProblems({ ...table, channels: new Map(), routes: [{ pipeline: "missing", with: {} }] })).toEqual([
    'route 0: unknown or disabled pipeline "missing"',
  ]);
  expect(routeTableWarnings(table)).toEqual([]);
  expect(routeTableWarnings({ ...table, routes: [{ if: "true ".repeat(30), pipeline: "p", with: {} }] })).toHaveLength(1);
  expect(routeTableWarnings({ ...table, routes: [{ id: "long", if: "true ".repeat(30), pipeline: "p", with: {} }] }).join()).toContain(
    "long",
  );
});
