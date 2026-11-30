import Ajv from "ajv";
import { z } from "zod";
import { DESCRIPTION, ScriptProtocolSchema, duration, scriptPath } from "./common.js";
import { envNames } from "./script.js";

export const ACTION_ID = /^[a-z][a-z0-9-]*[./][a-z0-9.-]+$/;

const ajv = new Ajv({ allErrors: true });

export function schemaProblem(schema: Record<string, unknown>): string | undefined {
  if (schema["type"] !== "object") return "a schema for with/outputs must declare type: object";
  try {
    ajv.compile(schema);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function jsonSchemaObject(): z.ZodType<Record<string, unknown>> {
  return z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
    const problem = schemaProblem(value);
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
  });
}

export const ActionFileSchema = z.strictObject({
  id: z.string().regex(ACTION_ID).optional(),
  description: DESCRIPTION,
  run: scriptPath(),
  with: jsonSchemaObject(),
  outputs: jsonSchemaObject(),
  protocol: ScriptProtocolSchema.default(1),
  requires: z.array(z.string()).default([]),
  args: z.array(z.string()).default([]),
  env: envNames().optional(),
  timeout: duration().optional(),
  parallelSafe: z.boolean().default(false),
  permissions: z.strictObject({ network: z.array(z.string()).default([]) }).optional(),
});

export type ActionFile = z.output<typeof ActionFileSchema>;
