import { z } from "zod/v4";
import { DESCRIPTION, ENABLED } from "./common.js";

export const SkillSchema = z.strictObject({
  id: z.string().optional(),
  name: z.string().optional(),
  description: DESCRIPTION,
  body: z.string().default(""),
  enabled: ENABLED,
});

export type Skill = Omit<z.output<typeof SkillSchema>, "id"> & { id: string };
