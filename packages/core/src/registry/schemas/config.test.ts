import { expect, test } from "bun:test";
import { CONFIG_VERSION, ConfigSchema } from "./config.js";

test("configVersion 2 is the only accepted format version", () => {
  expect(CONFIG_VERSION).toBe(2);
  expect(ConfigSchema.parse({ configVersion: 2 }).limits.maxConcurrent).toBe(2);
  expect(ConfigSchema.safeParse({ configVersion: 1 }).success).toBe(false);
  expect(ConfigSchema.safeParse({ extra: true }).success).toBe(false);
});
