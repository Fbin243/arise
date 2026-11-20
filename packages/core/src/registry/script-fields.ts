import { z } from "zod";

const DEFAULT_SCRIPT_TIMEOUT = 300;

export const ScriptFieldsSchema = z.object({
  run: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
  timeoutSec: z.number().positive().default(DEFAULT_SCRIPT_TIMEOUT),
});

export const ScriptRefSchema = z.union([z.string().min(1), ScriptFieldsSchema]);

export type ScriptFields = z.infer<typeof ScriptFieldsSchema>;
export type ScriptRef = z.infer<typeof ScriptRefSchema>;

export function scriptFieldsOf(ref: ScriptRef): ScriptFields {
  return typeof ref === "string" ? { run: ref, args: [], env: {}, timeoutSec: DEFAULT_SCRIPT_TIMEOUT } : ref;
}
