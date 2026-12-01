import { z } from "@arise/sdk";

export const VerifyCommandSchema = z.object({
  name: z.string(),
  run: z.string(),
  serial: z.boolean().default(false),
  timeoutMs: z.number().int().positive().optional(),
});

export const CodeConfigSchema = z.object({
  verify: z
    .object({
      commands: z.array(VerifyCommandSchema).default([]),
    })
    .prefault({}),
  plan: z
    .object({
      mode: z.enum(["grill", "direct", "auto"]).default("auto"),
      maxQuestionRounds: z.number().int().positive().default(5),
      maxRevisionRounds: z.number().int().positive().default(3),
    })
    .prefault({}),
});

export type CodeConfig = z.infer<typeof CodeConfigSchema>;
