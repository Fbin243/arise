export const SCRIPT_PROTOCOL = 1;

export const SCRIPT_KINDS = ["step", "cron", "webhook", "notify", "watch"] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];

export interface ScriptRunArgs {
  path: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  input: string;
  timeoutSec: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
}

export interface ScriptRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

export interface ScriptPort {
  run(args: ScriptRunArgs): Promise<ScriptRunResult>;
}

export const BUILTIN_TARGETS: readonly string[] = ["local", "telegram"];
