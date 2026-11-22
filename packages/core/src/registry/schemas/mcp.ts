import { z } from "zod/v4";
import { DESCRIPTION, ENABLED } from "./common.js";

export const McpSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  url: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: ENABLED,
});

export type Mcp = Omit<z.output<typeof McpSchema>, "id"> & { id: string };
