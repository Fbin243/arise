import { z } from "zod/v4";
import { DESCRIPTION, ENABLED, duration, eventName, expr, rate, scriptPath, template } from "./common.js";
import { MatchSchema, ThenSchema } from "./then.js";

const TriggerFieldsSchema = z.strictObject({
  description: DESCRIPTION,
  when: z.union([eventName(), z.array(eventName()).min(1)]),
  match: MatchSchema.optional(),
  if: expr().optional(),
  filter: scriptPath().optional(),
  dedupeKey: template().optional(),
  debounce: duration().optional(),
  rateLimit: rate().optional(),
  concurrency: z.number().int().positive().optional(),
  ["then"]: ThenSchema,
});

function exclusiveCondition(value: { match?: unknown; if?: string | undefined }, ctx: z.RefinementCtx): void {
  if (value.match !== undefined && value.if !== undefined) {
    ctx.addIssue({ code: "custom", message: "use either match (equality) or if (expression), not both", path: ["if"] });
  }
}

export const TriggerDeclarationSchema = TriggerFieldsSchema.superRefine(exclusiveCondition);
export const TriggerSchema = TriggerFieldsSchema.extend({ id: z.string().optional(), enabled: ENABLED }).superRefine(exclusiveCondition);

export type TriggerDoc = z.output<typeof TriggerSchema>;
export type TriggerDef = Omit<TriggerDoc, "id"> & { id: string };
