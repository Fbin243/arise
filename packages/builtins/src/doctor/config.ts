import { z } from "@arise/sdk";

export const DoctorConfigSchema = z.strictObject({
  enabled: z.boolean().default(true),
  repeatFailures: z.number().int().min(2).max(100).default(3),
  repeatCycles: z.number().int().min(2).max(20).default(3),
  idleMinutes: z.number().positive().default(20),
  blockedHours: z.number().positive().default(2),
  gateHours: z.number().positive().default(24),
  autoDiagnose: z.boolean().default(false),
  maxCostUsd: z.number().positive().max(10).default(1),
  dailyCostUsd: z.number().positive().max(100).default(5),
});
