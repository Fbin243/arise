import { expect, test } from "bun:test";
import { moduleSettings, parseConfig, parseConfigObject } from "./config.js";
import { ConfigSchema } from "./registry/schemas/config.js";

test("defaults keep a main base, discard scratch dirs and have no label limits", () => {
  const config = parseConfig("");
  expect(config.workspace).toEqual({ base: "main", keep: false });
  expect(config.limits.byLabel).toEqual({});
  expect(config.modules).toEqual({});
  expect(config.llm.providers).toEqual({});
});

test("reads openai-compatible llm providers by env name, not secret value", () => {
  const config = parseConfig("llm:\n  providers:\n    openai:\n      baseURL: http://127.0.0.1:4000/v1\n      apiKey: OPENAI_API_KEY\n");
  expect(config.llm.providers["openai"]).toEqual({ baseURL: "http://127.0.0.1:4000/v1", apiKey: "OPENAI_API_KEY" });
});

test("reads label limits for concurrency and daily cost", () => {
  const config = parseConfig("limits:\n  byLabel:\n    team:\n      support: { maxConcurrent: 2, maxCostPerDayUsd: 5 }\n");
  expect(config.limits.byLabel["team"]?.["support"]).toEqual({ maxConcurrent: 2, maxCostPerDayUsd: 5 });
  expect(ConfigSchema.safeParse({ limits: { byLabel: { team: { x: { maxConcurrent: 0 } } } } }).success).toBe(false);
});

test("reads the legacy integrations and extensions sections as modules, with notes", () => {
  const { config, notes } = parseConfigObject({
    integrations: { code: { plan: { mode: "direct" } } },
    extensions: { code: { plan: { maxRevisionRounds: 1 } }, github: { enabled: false } },
    modules: { code: { plan: { mode: "grill" } } },
  });
  expect(moduleSettings(config)).toEqual({
    code: { plan: { mode: "grill" } },
    github: { enabled: false },
  });
  expect(notes.join("\n")).toContain("integrations: is deprecated, use modules");
  expect(notes.join("\n")).toContain("extensions: is deprecated, use modules");
});

test("reads the legacy workspace base key", () => {
  const { config, notes } = parseConfigObject({ workspace: { baseBranch: "trunk" } });
  expect(config.workspace.base).toBe("trunk");
  expect(notes).toHaveLength(1);
  expect(parseConfigObject({ workspace: { base: "dev" } }).notes).toEqual([]);
});

test("agent overrides fold the legacy access values into permissions", () => {
  expect(parseConfig("agents:\n  w: { access: worktree-write }\n  r: { access: read-only }\n").agents["w"]?.permissions).toEqual({
    workspace: "write",
  });
  expect(() => parseConfig("agents:\n  w: { access: root }\n")).toThrow();
  expect(parseConfigObject("nope").config.modules).toEqual({});
});

test("configVersion 2 is strict and ignores unknown keys on v1", () => {
  expect(parseConfigObject({ configVersion: 2, pipeline: "p" }).notes).toEqual([]);
  expect(() => parseConfigObject({ configVersion: 2, extra: true })).toThrow("config invalid");
  const { notes } = parseConfigObject({ mystery: 1, limits: { maxConcurrent: 3 } });
  expect(notes.join("\n")).toContain("mystery");
  expect(() => parseConfigObject({ limits: { maxConcurrent: -1 } })).toThrow("config invalid");
});

test("the notification locale has no hardcoded non-English default", () => {
  expect(parseConfig("").notify.locale).toBe("en");
  expect(parseConfig("notify:\n  locale: vi\n").notify.locale).toBe("vi");
});
