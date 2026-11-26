export const STEPS = ["checking", "attaching", "spawning", "waiting", "logging_in", "restarting"] as const;
export const REASONS = ["port_busy", "spawn_error", "timeout", "login_error"] as const;

export type Step = (typeof STEPS)[number];
export type FailureReason = (typeof REASONS)[number];

export interface Starting {
  kind: "starting";
  step: Step;
}

export interface Ready {
  kind: "ready";
}

export interface Failed {
  kind: "failed";
  reason: FailureReason;
  detail: string;
  port: number | undefined;
}

export type Status = Starting | Ready | Failed;

export type StatusEvent = { type: "status"; status: Status } | { type: "retry" };

export const INITIAL: Status = { kind: "starting", step: "checking" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined => options.find((option) => option === value);

export function parseStatus(value: unknown): Status | undefined {
  if (!isRecord(value)) return undefined;
  if (value["kind"] === "ready") return { kind: "ready" };
  if (value["kind"] === "starting") {
    const step = oneOf(STEPS, value["step"]);
    return step === undefined ? undefined : { kind: "starting", step };
  }
  if (value["kind"] !== "failed") return undefined;
  const reason = oneOf(REASONS, value["reason"]);
  if (reason === undefined) return undefined;
  const detail = typeof value["detail"] === "string" ? value["detail"] : "";
  const port = typeof value["port"] === "number" ? value["port"] : undefined;
  return { kind: "failed", reason, detail, port };
}

export function reduce(current: Status, event: StatusEvent): Status {
  switch (event.type) {
    case "status":
      return event.status;
    case "retry":
      return current.kind === "failed" ? INITIAL : current;
  }
}
