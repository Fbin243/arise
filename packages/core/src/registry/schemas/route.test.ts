import { expect, test } from "bun:test";
import { ConfigSchema } from "./config.js";
import { RouteSchema, RoutesSchema } from "./route.js";

test("routes support static, script, conditions, filters and terminal replies", () => {
  const routes = RoutesSchema.parse([
    { id: "a", match: { "body.kind": "a" }, pipeline: "a", with: { mode: "{{ event.mode }}" } },
    { if: 'event.source == "cli"', route: "scripts/route.py", filter: "scripts/filter.py" },
    { else: "reply", deliver: ["local"] },
  ]);
  expect(routes).toHaveLength(3);
  expect(ConfigSchema.parse({ pipeline: "existing", routes }).pipeline).toBe("existing");
  expect(ConfigSchema.parse({}).routes).toEqual([]);
  expect(RouteSchema.parse({ pipeline: "p" })).toEqual({ pipeline: "p", with: {} });
  expect(RouteSchema.parse({ else: "reject" })).toEqual({ else: "reject", deliver: [] });
});

test("route schema rejects ambiguous conditions, keys, invalid scripts and ordering", () => {
  for (const route of [
    { pipeline: "p", match: {}, if: "true" },
    { pipeline: "p", route: "scripts/r.py" },
    { pipeline: "" },
    { route: "echo x | cat" },
    { pipeline: "p", with: { mode: "{{ x + y }}" } },
    { pipeline: "p", if: "event.x + 1" },
    { else: "reply" },
    { else: "reject", pipeline: "p" },
    { match: { x: null }, pipeline: "p" },
  ])
    expect(RouteSchema.safeParse(route).success).toBe(false);
  expect(RoutesSchema.safeParse([{ else: "reject" }, { pipeline: "p" }]).success).toBe(false);
  expect(
    RoutesSchema.safeParse([
      { id: "a", pipeline: "p" },
      { id: "a", route: "r.py" },
    ]).success,
  ).toBe(false);
});
