import { z } from "zod/v4";
import { DESCRIPTION, ENABLED, duration, scriptPath } from "./common.js";
import { type ScriptFields, envNames, lowerScript } from "./script.js";

export const GUARDRAIL_POINTS = ["beforeAgent", "afterAgent", "beforeStep", "afterStep"] as const;

export const GuardrailSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  on: z.array(z.enum(GUARDRAIL_POINTS)).min(1),
  run: scriptPath(),
  args: z.array(z.string()).default([]),
  env: envNames().optional(),
  timeout: duration().optional(),
  appliesTo: z.strictObject({ labels: z.record(z.string(), z.string()).default({}) }).optional(),
  enabled: ENABLED,
});

export type GuardrailDoc = z.output<typeof GuardrailSchema>;

export interface Guardrail extends ScriptFields {
  points: (typeof GUARDRAIL_POINTS)[number][];
  labels: Record<string, string>;
}

export function lowerGuardrail(doc: GuardrailDoc): Guardrail {
  return { ...lowerScript(doc.run, doc), points: doc.on, labels: doc.appliesTo?.labels ?? {} };
}
