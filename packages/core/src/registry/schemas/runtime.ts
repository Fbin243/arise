import { z } from "zod/v4";
import { DESCRIPTION, ENABLED } from "./common.js";

export const RuntimeCapabilitiesSchema = z.strictObject({
  structuredOutput: z.boolean().default(false),
  tools: z.boolean().default(false),
  mcp: z.boolean().default(false),
  conversation: z.boolean().default(true),
  abort: z.boolean().default(true),
});

export const RuntimeFileSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  protocol: z.literal("acp").default("acp"),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.union([z.array(z.string()), z.record(z.string(), z.string())]).default([]),
  capabilities: RuntimeCapabilitiesSchema.prefault({}),
  enabled: ENABLED,
});

export type RuntimeFile = Omit<z.output<typeof RuntimeFileSchema>, "id"> & { id: string };
