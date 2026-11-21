import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod/v4";
import { type Checked, checkDoc } from "./check.js";
import { layerVersion } from "./load.js";
import { normalizeEntry } from "./normalize.js";
import { Unsupported } from "./normalize-support.js";
import { ActionFileSchema } from "./schemas/action.js";
import { EventSchemaFile } from "./schemas/event.js";
import { GuardrailSchema } from "./schemas/guardrail.js";
import { type ConfigProblem, formatProblem, parseSource, problemAt } from "./yaml-source.js";

export class ConceptFileError extends Error {
  constructor(readonly problems: ConfigProblem[]) {
    super(problems.map(formatProblem).join("; "));
  }
}

function readDoc<S extends z.ZodType>(concept: string, schema: S, path: string): Checked<z.output<S>> {
  const { source, problems } = parseSource(path, readFileSync(path, "utf8"));
  const value = source.value;
  if (problems.length > 0 || typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, problems: problems.length > 0 ? problems : [problemAt(source, [], "expected a mapping")] };
  }
  const version = layerVersion({ dir: dirname(dirname(path)), source: "user" });
  const notes: string[] = [];
  let raw: unknown = value;
  if (version === 1) {
    try {
      const normalized = normalizeEntry(concept, Object.fromEntries(Object.entries(value)));
      raw = normalized.raw;
      notes.push(...normalized.notes);
    } catch (error) {
      if (error instanceof Unsupported) return { ok: false, problems: [problemAt(source, error.path, error.message)] };
      throw error;
    }
  }
  const checked = checkDoc(schema, raw, { source, mode: version === 2 ? "strict" : "legacy" });
  return checked.ok ? { ok: true, value: checked.value, notes: [...notes, ...checked.notes] } : checked;
}

export function readGuardrail(path: string): Checked<z.output<typeof GuardrailSchema>> {
  return readDoc("guardrails", GuardrailSchema, path);
}

export function readActionFile(path: string): Checked<z.output<typeof ActionFileSchema>> {
  return readDoc("actions", ActionFileSchema, path);
}

export function readEventSchema(path: string): Checked<z.output<typeof EventSchemaFile>> {
  return readDoc("events", EventSchemaFile, path);
}
