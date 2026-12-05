import { z } from "zod";
import { isValidTimezone } from "../../cron/schedule.js";
import { DESCRIPTION, ENABLED, minutes, duration } from "./common.js";
import type { JobParam } from "./watcher.js";
import { ThenSchema, type Then } from "./then.js";

const ParamSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
  description: z.string().default(""),
  required: z.boolean().default(false),
  default: z.string().optional(),
});

const InstanceSchema = z.strictObject({ params: z.record(z.string(), z.string()).default({}), every: duration().optional() });

export const CronSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  schedule: z.string().optional(),
  timezone: z.string().refine(isValidTimezone, "expected a valid timezone").optional(),
  catchUp: z.boolean().default(false),
  concurrency: z.enum(["skip", "parallel"]).default("skip"),
  ["then"]: ThenSchema,
  deliver: z.array(z.string()).default(["local"]),
  params: z.array(ParamSchema).default([]),
  instances: z.array(InstanceSchema).default([]),
  expires: duration().optional(),
  enabled: ENABLED,
});

export type CronDoc = z.output<typeof CronSchema>;

export interface JobInstance {
  params: Record<string, string>;
  every?: string | undefined;
}

export interface CronJob {
  id: string;
  description: string;
  schedule: string | undefined;
  timezone: string | undefined;
  enabled: boolean;
  then: Then;
  concurrency: "skip" | "parallel";
  catchUp: boolean;
  deliver: string[];
  params: JobParam[];
  ttlMin: number | undefined;
  instances: JobInstance[];
}

export type CronThen = Then;

export function lowerCron(doc: CronDoc, id: string): CronJob {
  return {
    id,
    description: doc.description,
    schedule: doc.schedule,
    timezone: doc.timezone,
    enabled: doc.enabled,
    ["then"]: doc.then,
    concurrency: doc.concurrency,
    catchUp: doc.catchUp,
    deliver: doc.deliver,
    params: doc.params,
    ttlMin: doc.expires === undefined ? undefined : minutes(doc.expires),
    instances: doc.instances,
  };
}
