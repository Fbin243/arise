function failureStatus(error: unknown, depth = 0): number | undefined {
  if (depth > 8 || typeof error !== "object" || error === null) return;
  if ("status" in error && typeof error.status === "number" && Number.isInteger(error.status)) return error.status;
  if ("response" in error) {
    const status = failureStatus(error.response, depth + 1);
    if (status !== undefined) return status;
  }
  return "cause" in error && error.cause !== error ? failureStatus(error.cause, depth + 1) : undefined;
}

export function providerFailure(endpoint: string, error: unknown): string {
  if (error instanceof ClaudeRuntimeError) return error.message;
  const status = failureStatus(error);
  return `${endpoint} failed${status === undefined ? "" : ` (HTTP ${status})`}. Check runtime integration availability and sign in again. Other accounts were not changed.`;
}

export class ClaudeRuntimeError extends Error {
  constructor(endpoint: string, cause: unknown) {
    super(providerFailure(endpoint, cause), { cause });
  }
}
