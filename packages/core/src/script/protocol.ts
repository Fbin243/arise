import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { ScriptPort, ScriptRunResult } from "@arise/sdk/ports";
import { SCRIPT_PROTOCOL, type ScriptKind, type ScriptOutput, type ScriptProtocol } from "@arise/sdk/protocol";

export const SILENT = "[SILENT]";
export const MAX_OUTPUT_BYTES = 1_000_000;
export const DEFAULT_TIMEOUT_SEC = 300;
export const EX_TEMPFAIL = 75;
export const SCRIPT_FEATURES = "retry";

export interface ScriptSpec {
  run: string;
  args: string[];
  env: Record<string, string>;
  timeoutSec: number;
}

export interface ScriptScope {
  kind: ScriptKind;
  protocol?: ScriptProtocol;
  dirs: string[];
  cwd: string;
  home: string | null;
  key(name: string): string | undefined;
  extraEnv?: Record<string, string>;
  signal?: AbortSignal;
}

export function scriptDirs(entryPath: string | undefined, home: string | null): string[] {
  const dirs: string[] = [];
  if (entryPath !== undefined && entryPath !== "") dirs.push(join(dirname(dirname(entryPath)), "scripts"));
  if (home !== null) dirs.push(join(home, "scripts"));
  return [...new Set(dirs)];
}

export function resolveRun(run: string, dirs: string[], exists: (path: string) => boolean = existsSync): string {
  if (isAbsolute(run)) return run;
  for (const dir of dirs) {
    const rooted = join(dirname(dir), run);
    if (run.includes("/") && exists(rooted)) return rooted;
    const candidate = join(dir, run);
    if (exists(candidate)) return candidate;
  }
  if (run.startsWith("scripts/")) return join(dirname(dirs[0] ?? "./scripts"), run);
  if (run.includes("/")) return join(dirs[0] ?? ".", run);
  return run;
}

export function expandKeys(env: Record<string, string>, lookup: (name: string) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    out[name] = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_whole, key: string) => {
      const found = lookup(key);
      if (found === undefined || found === "") throw new Error(`key ${key} is not set (referenced by env ${name})`);
      return found;
    });
  }
  return out;
}

export function expandSecret(value: string | undefined, lookup: (name: string) => string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const ref = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value.trim());
  return lookup(ref === null ? value.trim() : (ref[1] ?? ""));
}

function tail(text: string, max = 2000): string {
  const t = text.trim();
  return t.length > max ? `…${t.slice(-max)}` : t;
}

function failure(r: ScriptRunResult, timeoutSec: number): ScriptOutput {
  if (r.timedOut) {
    return {
      kind: "failed",
      timedOut: true,
      detail: `timed out after ${timeoutSec}s${r.stderr.trim() === "" ? "" : `: ${tail(r.stderr)}`}`,
    };
  }
  const text = r.stderr.trim() === "" ? r.stdout : r.stderr;
  const detail = `exit ${String(r.exitCode)}${text.trim() === "" ? "" : `: ${tail(text)}`}`;
  return { kind: "failed", detail, ...(r.exitCode === EX_TEMPFAIL ? { transient: true } : {}) };
}

function structured(out: string): ScriptOutput {
  if (!out.startsWith("{")) return { kind: "text", text: out };
  try {
    const parsed: unknown = JSON.parse(out);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return { kind: "json", value: parsed as Record<string, unknown> };
    }
  } catch {
    return { kind: "text", text: out };
  }
  return { kind: "text", text: out };
}

export function parseOutput(r: ScriptRunResult, timeoutSec: number): ScriptOutput {
  if (r.timedOut || r.exitCode !== 0) return failure(r, timeoutSec);
  const out = r.stdout.trim();
  return out === "" || out === SILENT ? { kind: "silent" } : structured(out);
}

export async function runScript(
  port: ScriptPort,
  spec: ScriptSpec,
  scope: ScriptScope,
  fields: Record<string, unknown>,
): Promise<ScriptOutput> {
  let env: Record<string, string>;
  try {
    env = expandKeys(spec.env, scope.key);
  } catch (e) {
    return { kind: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
  const path = resolveRun(spec.run, scope.dirs);
  const protocol = scope.protocol ?? SCRIPT_PROTOCOL;
  const result = await port
    .run({
      path,
      args: spec.args,
      cwd: scope.cwd,
      env: {
        ...env,
        ...scope.extraEnv,
        ARISE_PROTOCOL: String(protocol),
        ARISE_KIND: scope.kind,
        ARISE_FEATURES: SCRIPT_FEATURES,
        ARISE_HOME: scope.home ?? "",
      },
      input: JSON.stringify({ protocol, kind: scope.kind, ...fields }),
      timeoutSec: spec.timeoutSec,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      ...(scope.signal === undefined ? {} : { signal: scope.signal }),
    })
    .catch((e: unknown) => ({ spawnError: e instanceof Error ? e.message : String(e) }));
  if ("spawnError" in result) return { kind: "failed", detail: `could not start ${spec.run}: ${result.spawnError}` };
  return parseOutput(result, spec.timeoutSec);
}

export function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export interface ScriptEvent {
  name: string;
  payload: Record<string, unknown>;
  key?: string;
}

export function eventsOf(v: unknown): ScriptEvent[] {
  if (!Array.isArray(v)) return [];
  const out: ScriptEvent[] = [];
  for (const item of v) {
    const r = recordOf(item);
    if (typeof r["name"] !== "string" || r["name"] === "") continue;
    out.push({ name: r["name"], payload: recordOf(r["payload"]), ...(typeof r["key"] === "string" ? { key: r["key"] } : {}) });
  }
  return out;
}

export interface StartRequest {
  pipeline?: string;
  repo?: string;
  prompt: string;
  facts: Record<string, unknown>;
  labels: Record<string, string>;
  dedupeKey?: string;
}

export function startsOf(v: unknown): StartRequest[] {
  if (!Array.isArray(v)) return [];
  const out: StartRequest[] = [];
  for (const item of v) {
    const r = recordOf(item);
    if (typeof r["prompt"] !== "string" || r["prompt"].trim() === "") continue;
    out.push({
      ...(typeof r["pipeline"] === "string" && r["pipeline"] !== "" ? { pipeline: r["pipeline"] } : {}),
      ...(typeof r["repo"] === "string" && r["repo"] !== "" ? { repo: r["repo"] } : {}),
      prompt: r["prompt"],
      facts: recordOf(r["facts"]),
      labels: Object.fromEntries(Object.entries(recordOf(r["labels"])).filter((e): e is [string, string] => typeof e[1] === "string")),
      ...(typeof r["dedupeKey"] === "string" && r["dedupeKey"] !== "" ? { dedupeKey: r["dedupeKey"] } : {}),
    });
  }
  return out;
}
