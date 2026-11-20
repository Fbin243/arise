import Ajv from "ajv";
import { z } from "zod";

export function jsonSchema(schema: Record<string, unknown>): z.ZodType<Record<string, unknown>> {
  if (schema["type"] !== "object") throw new Error("action schemas must declare type: object");
  const validate = new Ajv({ allErrors: true }).compile(schema);
  return z.record(z.unknown()).superRefine((value, ctx) => {
    if (validate(value)) return;
    for (const error of validate.errors ?? []) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: error.instancePath.split("/").filter(Boolean),
        message: error.message ?? "invalid value",
      });
    }
  });
}
