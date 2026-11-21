import { z } from "zod/v4";
import { DESCRIPTION, ENABLED } from "./common.js";

export const ToolSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  command: z.string(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  enabled: ENABLED,
});

export type Tool = Omit<z.output<typeof ToolSchema>, "id"> & { id: string };
