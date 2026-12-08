import { z } from "zod";
import { DESCRIPTION, ENABLED } from "./common.js";

export const WORKSPACE_ACCESS = ["read", "write"] as const;

const OpencodeOptions = z.strictObject({
  tools: z.record(z.string(), z.boolean()).prefault({}),
  maxQuestions: z.number().int().min(0).optional(),
});

export const AgentSchema = z.strictObject({
  id: z.string().optional(),
  name: z.string().optional(),
  role: z.string().default(""),
  description: DESCRIPTION,
  model: z.string().min(1).optional(),
  runtime: z.string().default("opencode"),
  runtimeOptions: z
    .object({ opencode: OpencodeOptions.prefault({}) })
    .catchall(z.record(z.string(), z.unknown()))
    .prefault({}),
  fallbackModels: z.array(z.string()).default([]),
  permissions: z
    .strictObject({
      workspace: z.enum(WORKSPACE_ACCESS).default("read"),
      shell: z.array(z.string().trim().min(1)).default([]),
    })
    .prefault({}),
  skills: z.array(z.string()).default([]),
  mcps: z.array(z.string()).default([]),
  guardrails: z.array(z.string()).default([]),
  deliver: z.array(z.string()).default([]),
  aliases: z.array(z.string()).default([]),
  system: z.string().default(""),
  avatar: z.strictObject({ animal: z.string().trim().min(1).optional(), color: z.string().trim().min(1).optional() }).optional(),
  enabled: ENABLED,
});

export type Agent = Omit<z.output<typeof AgentSchema>, "id"> & { id: string };
