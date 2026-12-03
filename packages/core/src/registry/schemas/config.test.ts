import { expect, test } from "bun:test";
import { CONFIG_VERSION, ConfigSchema } from "./config.js";

test("configVersion 1 is the only accepted format version", () => {
  expect(CONFIG_VERSION).toBe(1);
  expect(ConfigSchema.parse({ configVersion: 1 }).limits.maxConcurrent).toBe(2);
  expect(ConfigSchema.parse({}).configVersion).toBe(1);
  expect(ConfigSchema.parse({ configVersion: 1 }).configVersion).toBe(1);
  for (const configVersion of [0, 2, 3, "1", null, true]) {
    expect(() => ConfigSchema.parse({ configVersion })).toThrow(
      `configVersion ${String(configVersion)} is not supported; this arise reads configVersion 1`,
    );
  }
  expect(ConfigSchema.safeParse({ extra: true }).success).toBe(false);
});

test("models are optional and no summarizer model is hardcoded", () => {
  expect(ConfigSchema.parse({}).model).toBeUndefined();
  expect(ConfigSchema.parse({}).summarizer.model).toBeUndefined();
  expect(ConfigSchema.parse({ model: "test/default", summarizer: { model: "test/small" } })).toMatchObject({
    model: "test/default",
    summarizer: { model: "test/small" },
  });
  expect(ConfigSchema.safeParse({ model: "" }).success).toBe(false);
});

test("registry reload defaults on and can be disabled", () => {
  expect(ConfigSchema.parse({}).registry.autoReload).toBe(true);
  expect(ConfigSchema.parse({ registry: {} }).registry.autoReload).toBe(true);
  expect(ConfigSchema.parse({ registry: { autoReload: false } }).registry.autoReload).toBe(false);
});

test("registry settings reject invalid types and unknown keys", () => {
  for (const registry of [false, null, { autoReload: "false" }, { autoReload: 1 }, { unknown: true }]) {
    expect(ConfigSchema.safeParse({ registry }).success).toBe(false);
  }
});

test("normalizes scalar and paired context limits with a default of 100K", () => {
  expect(ConfigSchema.parse({}).contextLimits).toEqual({ default: { min: 100000, max: 100000 }, byModel: {} });
  expect(
    ConfigSchema.parse({
      contextLimits: {
        default: { min: 1, max: 200000 },
        byModel: { "test/scalar": 64000, "test/percent": "1%", "test/vendor/model": { min: "9%", max: "100%" } },
      },
    }).contextLimits,
  ).toEqual({
    default: { min: 1, max: 200000 },
    byModel: {
      "test/scalar": { min: 64000, max: 64000 },
      "test/percent": { min: "1%", max: "1%" },
      "test/vendor/model": { min: "9%", max: "100%" },
    },
  });
  expect(ConfigSchema.parse({ contextLimits: { default: "100%" } }).contextLimits.default).toEqual({ min: "100%", max: "100%" });
});

test("rejects invalid context limit values and incomplete or misspelled pairs", () => {
  for (const invalid of [0, -1, 0.5, Infinity, "1000", "0%", "-1%", "1.5%", "101%", " 10%", "10% ", "01%", "10%\n", null]) {
    expect(ConfigSchema.safeParse({ contextLimits: { default: invalid } }).success).toBe(false);
    expect(ConfigSchema.safeParse({ contextLimits: { byModel: { "test/model": { min: invalid, max: 1000 } } } }).success).toBe(false);
  }
  for (const invalid of [{ min: 10 }, { max: 10 }, { min: 5, max: 10, extra: true }]) {
    expect(ConfigSchema.safeParse({ contextLimits: { default: invalid } }).success).toBe(false);
  }
});

test("rejects malformed model identifiers at the model key", () => {
  for (const id of ["model", "test/", "/model", "test//model", "test/has space", "test/model#variant", "test/model/"]) {
    const result = ConfigSchema.safeParse({ contextLimits: { byModel: { [id]: 1000 } } });
    expect(result.error?.issues).toMatchObject([{ path: ["contextLimits", "byModel", id] }]);
  }
});

test("reports reversed and mixed-unit context bounds at the offending max field", () => {
  for (const bounds of [
    { min: 1000, max: 999 },
    { min: "100%", max: "99%" },
  ]) {
    const result = ConfigSchema.safeParse({ contextLimits: { default: bounds } });
    expect(result.error?.issues).toMatchObject([
      { path: ["contextLimits", "default", "max"], message: "max must be greater than or equal to min" },
    ]);
  }
  for (const bounds of [
    { min: "80%", max: 1000 },
    { min: 1000, max: "80%" },
  ]) {
    const result = ConfigSchema.safeParse({ contextLimits: { byModel: { "test/model": bounds } } });
    expect(result.error?.issues).toMatchObject([
      { path: ["contextLimits", "byModel", "test/model", "max"], message: "min and max must both use tokens or both use percentages" },
    ]);
  }
});
