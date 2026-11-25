import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseConfig } from "@arise/core";
import { parse } from "yaml";
import { initConfig, starterRoutes } from "./init-config.js";
import { setup } from "./test-support.js";

test("init writes starter routes that send requests to the router and reject the rest", () => {
  const s = setup({}, undefined, {
    "pipelines/router.yaml": "id: router\nsteps:\n  - { id: r, uses: facts.set, with: { values: { a: 1 } } }\n",
  });
  expect(starterRoutes(s.engine)).toEqual([
    { id: "router", pipeline: "router", with: { pipelines: ["simple"], mode: "{{ event.mode }}" } },
    { else: "reject" },
  ]);
  const dir = join(s.dir, "fresh");
  const result = initConfig(s.engine, dir, "test/chosen");
  expect(result.created).toContain(join(dir, "config.yaml"));
  const config = parseConfig(readFileSync(join(dir, "config.yaml"), "utf8"));
  expect(config.model).toBe("test/chosen");
  expect(config.routes).toEqual([
    { id: "router", pipeline: "router", with: { pipelines: ["simple"], mode: "{{ event.mode }}" } },
    { else: "reject", deliver: [] },
  ]);
  expect(existsSync(join(dir, "schemas", "config.schema.json"))).toBe(true);
});

test("init without a router pipeline writes only the closing reject", () => {
  const s = setup();
  expect(starterRoutes(s.engine)).toEqual([{ else: "reject" }]);
  const dir = join(s.dir, "plain");
  initConfig(s.engine, dir);
  expect(parse(readFileSync(join(dir, "config.yaml"), "utf8").replace(/^#.*\n/, ""))).toEqual({
    configVersion: 1,
    routes: [{ else: "reject" }],
  });
});
