import { expect, test } from "bun:test";
import { CONFIG_VERSION, ConfigSchema } from "./config.js";

test("CLI unattended configuration defaults empty and validates only its shape", () => {
  expect(ConfigSchema.parse({}).cli.unattendedOperations).toEqual([]);
  expect(ConfigSchema.parse({ cli: {} }).cli.unattendedOperations).toEqual([]);
  expect(ConfigSchema.parse({ cli: { unattendedOperations: ["execution_name"] } }).cli.unattendedOperations).toEqual(["execution_name"]);
  for (const cli of [null, [], { bypass: true }, { unattendedOperations: true }, { unattendedOperations: [""] }]) {
    expect(ConfigSchema.safeParse({ cli }).success).toBe(false);
  }
});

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
