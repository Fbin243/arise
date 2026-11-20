import type { StepError, StepErrorKind } from "./types.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function stepError(kind: StepErrorKind, message: string): StepError {
  return { kind, message };
}
