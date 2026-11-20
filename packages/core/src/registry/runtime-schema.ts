import { z } from "zod";

export const RuntimeCapabilitiesSchema = z.object({
  structuredOutput: z.boolean().default(false),
  tools: z.boolean().default(false),
  mcp: z.boolean().default(false),
  conversation: z.boolean().default(true),
  abort: z.boolean().default(true),
});

export const RuntimeFileSchema = z.object({
  id: z.string(),
  protocol: z.literal("acp").default("acp"),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.union([z.array(z.string()), z.record(z.string())]).default([]),
  capabilities: RuntimeCapabilitiesSchema.default({
    structuredOutput: false,
    tools: false,
    mcp: false,
    conversation: true,
    abort: true,
  }),
  enabled: z.boolean().default(true),
});

export type RuntimeFile = z.infer<typeof RuntimeFileSchema>;
