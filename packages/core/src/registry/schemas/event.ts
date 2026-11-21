import { z } from "zod/v4";
import { DESCRIPTION } from "./common.js";
import { jsonSchemaObject } from "./action.js";

export const EventSchemaFile = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  schema: jsonSchemaObject(),
  key: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/, { message: "expected a dotted field path such as id or ticket.id" })
    .optional(),
});
