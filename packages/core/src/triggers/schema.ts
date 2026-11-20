import { z } from "zod";

export const TriggerThenSchema = z.object({
  uses: z.string().min(1),
  with: z.record(z.unknown()).default({}),
});

export const TriggerSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  when: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  if: z.union([z.string(), z.record(z.unknown())]).optional(),
  filter: z.string().optional(),
  dedupeKey: z.string().optional(),
  debounce: z.string().optional(),
  rateLimit: z.string().optional(),
  concurrency: z.number().int().positive().optional(),
  then: TriggerThenSchema,
  enabled: z.boolean().default(true),
});

export type TriggerDef = z.infer<typeof TriggerSchema>;

export const WatcherFileSchema = z.object({
  id: z.string(),
  description: z.string().default(""),
  params: z.record(z.unknown()).default({}),
  emits: z.array(z.string()).default([]),
  every: z.string().optional(),
  run: z.string().min(1),
  then: TriggerThenSchema.optional(),
  instances: z.array(z.object({ params: z.record(z.string()).default({}), every: z.string().optional() })).default([]),
  ttlMin: z.number().positive().optional(),
  deliver: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
});

export type WatcherFile = z.infer<typeof WatcherFileSchema>;
