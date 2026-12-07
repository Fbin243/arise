import { expect, test } from "bun:test";
import { DoctorConfigSchema } from "./config.js";

test("doctor thresholds default conservatively and reject unsafe budgets", () => {
  expect(DoctorConfigSchema.parse({})).toMatchObject({
    enabled: true,
    repeatFailures: 3,
    repeatCycles: 3,
    idleMinutes: 20,
    blockedHours: 2,
    gateHours: 24,
    autoDiagnose: false,
    maxCostUsd: 1,
    dailyCostUsd: 5,
  });
  expect(DoctorConfigSchema.safeParse({ maxCostUsd: 0 }).success).toBe(false);
  expect(DoctorConfigSchema.safeParse({ repeatCycles: 1 }).success).toBe(false);
  expect(DoctorConfigSchema.safeParse({ arbitrary: true }).success).toBe(false);
});
