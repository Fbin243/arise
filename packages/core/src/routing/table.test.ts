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
  expect(table.pipelines.has("p")).toBe(true);
  expect(table.pipelines.has("off")).toBe(false);
  expect(table.choices).toEqual(["p"]);
  expect([...table.channels.keys()].sort()).toEqual(["bad", "c"]);
  expect(routeTableProblems(table)).toEqual([
    'channel bad: unknown or disabled pipeline "missing"',
    'route bad: unknown or disabled pipeline "off"',
  ]);
  expect(routeTableProblems({ ...table, channels: new Map(), routes: [{ pipeline: "missing", with: {} }] })).toEqual([
    'route 0: unknown or disabled pipeline "missing"',
  ]);
  expect(routeTableWarnings(table).filter((w) => w.includes("long if"))).toEqual([]);
  expect(routeTableWarnings({ ...table, routes: [] })).toHaveLength(2);
  expect(routeTableWarnings({ ...table, channels: new Map(), routes: [{ if: "true ".repeat(30), pipeline: "p", with: {} }] })).toHaveLength(
    1,
  );
  expect(
    routeTableWarnings({ ...table, channels: new Map(), routes: [{ id: "long", if: "true ".repeat(30), pipeline: "p", with: {} }] }).join(),
  ).toContain("long");
});

test("route tables accept the short alias of a namespaced pipeline but suggest only its full id", () => {
  const home = tree({ "pipelines/p.yaml": "steps: [{id: s, uses: script, with: {shell: ok}}]" });
  const registries = loadRegistries(standardLayers(home, null, "/nonexistent"));
  const entry = registries.pipelines.get("p");
  if (entry === undefined) throw new Error("missing pipeline");
  const full = { ...entry, id: "acme/pack:p" };
  class Aliased extends Map<string, typeof full> {
    override get(key: string) {
      return super.get(key) ?? super.get(key === "p" ? "acme/pack:p" : key);
    }
  }
  const pipelines = new Aliased([["acme/pack:p", full]]);
  const table = routeTable(ConfigSchema.parse({}), { ...registries, pipelines });
  expect(table.pipelines.has("p")).toBe(true);
  expect(table.pipelines.has("acme/pack:p")).toBe(true);
  expect(table.pipelines.has("q")).toBe(false);
  expect(table.choices).toEqual(["acme/pack:p"]);
});

test("only channels that set pipeline get a deprecation warning", () => {
  const home = tree({
    "pipelines/p.yaml": "steps: [{id: s, uses: script, with: {shell: ok}}]",
    "channels/c.yaml": "send: c.py\npipeline: p",
    "channels/no.yaml": "send: c.py",
  });
  const registries = loadRegistries(standardLayers(home, null, "/nonexistent"));
  const warnings = routeTableWarnings(routeTable(ConfigSchema.parse({}), registries));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("channel c:");
  expect(warnings[0]).toContain("deprecated");
});
