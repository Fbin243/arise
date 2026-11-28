import { jsonSchema } from "../actions/json-schema.js";
import { PolicyError } from "../fsm/errors.js";
import type { AgentRunResult } from "@arise/sdk/ports";

export class AgentResultError extends PolicyError {
  constructor(
    message: string,
    readonly result: AgentRunResult,
  ) {
    super(message, false);
  }
}

export function outputValidator(schema: Record<string, unknown> | undefined) {
  if (schema === undefined) return;
  try {
    return jsonSchema(schema);
  } catch (error) {
    throw new PolicyError(`invalid agent output schema: ${error instanceof Error ? error.message : String(error)}`, false);
  }
}

export function structuredOutput(text: string, schema: Record<string, unknown>): Record<string, unknown> {
  const validator = outputValidator(schema);
  try {
    const value: unknown = JSON.parse(text);
    if (validator === undefined) throw new Error("missing output validator");
    return validator.parse(value);
  } catch (error) {
    throw new PolicyError(`invalid structured agent result: ${error instanceof Error ? error.message : String(error)}`, false);
  }
}

export function finalOutput(text: string, schema: Record<string, unknown> | undefined, needsInput = false) {
  return schema === undefined || needsInput ? { text } : { text, output: structuredOutput(text, schema) };
}
