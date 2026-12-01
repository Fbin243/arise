import { expect, test } from "bun:test";
import { CodeConfigSchema, VerifyCommandSchema } from "./config.js";

test("verification commands preserve optional positive deadlines without changing defaults", () => {
  expect(CodeConfigSchema.parse({}).verify.commands).toEqual([]);
  expect(VerifyCommandSchema.parse({ name: "test", run: "test" })).toEqual({ name: "test", run: "test", serial: false });
  const command = { name: "test", run: "test", timeoutMs: 1800000 };
  expect(CodeConfigSchema.parse({ verify: { commands: [command] } }).verify.commands[0]).toEqual({ ...command, serial: false });
  for (const timeoutMs of [0, -1, 1.5, "1800000"]) {
    expect(VerifyCommandSchema.safeParse({ ...command, timeoutMs }).success).toBe(false);
  }
});
