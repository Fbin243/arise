import type { StepError, StepErrorKind } from "./types.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class PolicyError extends Error {
  constructor(
    message: string,
    readonly needsHuman: boolean,
  ) {
    super(message);
    this.name = "PolicyError";
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function stepError(kind: StepErrorKind, message: string): StepError {
  return { kind, message };
}
