import { z } from "zod/v4";
import { templated } from "./common.js";

export const ThenSchema = z.strictObject({
  uses: z.string().min(1),
  with: templated().prefault({}),
});

export type Then = z.output<typeof ThenSchema>;

export const MatchSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .describe("Equality match on fields: every listed field must equal the given literal.");
