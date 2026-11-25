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

test("module settings use the current section and reject unsupported sections", () => {
  const { config } = parseConfigObject({ modules: { code: { plan: { mode: "grill" } } } });
  expect(moduleSettings(config)).toEqual({ code: { plan: { mode: "grill" } } });
  for (const key of ["integrations", "extensions"]) {
    expect(() => parseConfigObject({ [key]: {} })).toThrow("unsupported key, use modules");
  }
});

test("rejects the unsupported workspace base key with a replacement hint", () => {
  expect(() => parseConfigObject({ workspace: { baseBranch: "trunk" } })).toThrow("unsupported key, use workspace.base");
  expect(parseConfigObject({ workspace: { base: "dev" } }).config.workspace.base).toBe("dev");
});

test("rejects unsupported agent overrides and non-mappings", () => {
  expect(() => parseConfig("agents:\n  w: { access: worktree-write }\n")).toThrow("unsupported key, use permissions");
  expect(() => parseConfigObject("nope")).toThrow("config invalid");
});

test("configuration is strict with or without a version marker", () => {
  expect(parseConfigObject({}).config.configVersion).toBe(1);
  expect(() => parseConfigObject({ configVersion: 2 })).toThrow("configVersion 2 is not supported; this arise reads configVersion 1");
  expect(() => parseConfigObject({ configVersion: 1, pipeline: "p" })).toThrow("pipeline unsupported key, there is no default pipeline");
  expect(() => parseConfigObject({ configVersion: 1, extra: true })).toThrow("config invalid");
  expect(() => parseConfigObject({ mystery: 1, limits: { maxConcurrent: 3 } })).toThrow("mystery unsupported key");
  expect(() => parseConfigObject({ limits: { maxConcurrent: -1 } })).toThrow("config invalid");
});

test("the notification locale has no hardcoded non-English default", () => {
  expect(parseConfig("").notify.locale).toBe("en");
  expect(parseConfig("notify:\n  locale: vi\n").notify.locale).toBe("vi");
});
