import { readFileSync } from "node:fs";
import type { z } from "zod/v4";
import { type Checked, checkDoc } from "./check.js";
import { ActionFileSchema } from "./schemas/action.js";
import { EventSchemaFile } from "./schemas/event.js";
import { GuardrailSchema } from "./schemas/guardrail.js";
import { type ConfigProblem, formatProblem, parseSource, problemAt } from "./yaml-source.js";

export class ConceptFileError extends Error {
  constructor(readonly problems: ConfigProblem[]) {
    super(problems.map(formatProblem).join("; "));
  }
}

function readDoc<S extends z.ZodType>(schema: S, path: string): Checked<z.output<S>> {
  const { source, problems } = parseSource(path, readFileSync(path, "utf8"));
  const value = source.value;
  if (problems.length > 0 || typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, problems: problems.length > 0 ? problems : [problemAt(source, [], "expected a mapping")] };
  }
  return checkDoc(schema, value, { source });
}

export function readGuardrail(path: string): Checked<z.output<typeof GuardrailSchema>> {
  return readDoc(GuardrailSchema, path);
}

export function readActionFile(path: string): Checked<z.output<typeof ActionFileSchema>> {
  return readDoc(ActionFileSchema, path);
}

export function readEventSchema(path: string): Checked<z.output<typeof EventSchemaFile>> {
  return readDoc(EventSchemaFile, path);
}
