import { z } from "@arise/sdk";

const MONITOR_TRIGGERS = ["stuck", "waiting", "checks", "runtime", "failed"] as const;
const MONITOR_AUTONOMY = ["observe", "safe", "full"] as const;

const MonitorConfigSchema = z.strictObject({
  enabled: z.boolean().default(false),
  agent: z.string().trim().min(1).default("arise"),
  autonomy: z.enum(MONITOR_AUTONOMY).default("safe"),
  triggers: z.array(z.enum(MONITOR_TRIGGERS)).default([...MONITOR_TRIGGERS]),
  maxCostUsd: z.number().positive().max(10).default(1),
  dailyCostUsd: z.number().positive().max(100).default(5),
});

export const DoctorConfigSchema = z.strictObject({
  enabled: z.boolean().default(true),
  repeatFailures: z.number().int().min(2).max(100).default(3),
  repeatCycles: z.number().int().min(2).max(20).default(3),
  idleMinutes: z.number().positive().default(20),
  blockedHours: z.number().positive().default(2),
  gateHours: z.number().positive().default(24),
  monitor: MonitorConfigSchema.prefault({}),
});
