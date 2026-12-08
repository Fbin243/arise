import { type EngineDeps, type Store, questValues, renderDeep } from "@arise/core";

export const MAX_STEP_IO_CHARS = 8000;

export function ioText(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "object" && Object.keys(value).length === 0) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return text.length > MAX_STEP_IO_CHARS ? `${text.slice(0, MAX_STEP_IO_CHARS)}\n…` : text;
}

export interface StepIo {
  fields(stepId: string, options: Record<string, unknown> | null, status: string | null): { input: string | null; outputs: string | null };
}

export function stepIo(store: Store, deps: EngineDeps | undefined, questId: string): StepIo {
  let values: Record<string, unknown> | undefined;
  let outputs: Record<string, Record<string, unknown>> | undefined;
  const input = (options: Record<string, unknown>) => {
    if (deps === undefined) return ioText(options);
    values ??= questValues(deps, questId);
    return ioText(renderDeep(options, values));
  };
  return {
    fields(stepId, options, status) {
      outputs ??= store.outputs.all(questId);
      return { input: options === null || status === "pending" ? null : input(options), outputs: ioText(outputs[stepId]) };
    },
  };
}
