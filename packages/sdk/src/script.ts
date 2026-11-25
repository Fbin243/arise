export const SCRIPT_PROTOCOL = 1;

export const SCRIPT_KINDS = ["step", "cron", "webhook", "notify", "watch", "guardrail", "route"] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];

export type ScriptOutput =
  | { kind: "silent" }
  | { kind: "text"; text: string }
  | { kind: "json"; value: Record<string, unknown> }
  | { kind: "failed"; detail: string; timedOut?: boolean; transient?: boolean };

export const BUILTIN_TARGETS: readonly string[] = ["local", "telegram"];
