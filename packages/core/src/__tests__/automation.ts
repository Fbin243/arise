import { type CronJob, CronSchema } from "../registry/automation-schemas.js";

export function cronJob(id: string, uses: string, options: Record<string, unknown>, extra: Record<string, unknown> = {}): CronJob {
  return CronSchema.parse({ id, then: { uses, with: options }, ...extra });
}
