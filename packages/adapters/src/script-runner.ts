import { existsSync, statSync } from "node:fs";
import { extname } from "node:path";
import type { ScriptPort, ScriptRunArgs, ScriptRunResult } from "@arise/sdk/ports";
import { procId, procName } from "./proc-name.js";

const DEFAULT_MAX_BYTES = 1_000_000;
const KILL_GRACE_MS = 2000;
const DRAIN_GRACE_MS = 500;

const INTERPRETERS: Record<string, string[]> = {
  ".py": ["python3"],
  ".sh": ["bash"],
  ".js": ["bun"],
  ".ts": ["bun"],
  ".mjs": ["bun"],
  ".rb": ["ruby"],
};

export function commandFor(path: string, args: string[]): string[] {
  if (!existsSync(path) || !statSync(path).isFile()) return [path, ...args];
  const executable = (statSync(path).mode & 0o111) !== 0;
  const interpreter = INTERPRETERS[extname(path).toLowerCase()];
  if (!executable && interpreter !== undefined) return [...interpreter, path, ...args];
  if (!executable) return ["sh", path, ...args];
  return [path, ...args];
}

interface Collector {
  chunks: Uint8Array[];
  size: number;
  truncated: boolean;
  done: Promise<void>;
}

function collect(stream: ReadableStream<Uint8Array> | undefined, max: number): Collector {
  const c: Collector = { chunks: [], size: 0, truncated: false, done: Promise.resolve() };
  if (stream === undefined) return c;
  c.done = (async () => {
    for await (const chunk of stream) {
      const room = max - c.size;
      if (room <= 0) {
        c.truncated = true;
        continue;
      }
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      if (part.length < chunk.length) c.truncated = true;
      c.chunks.push(part);
      c.size += part.length;
    }
  })().then(
    () => undefined,
    () => {
      c.truncated = true;
    },
  );
  return c;
}

const text = (c: Collector): string => Buffer.concat(c.chunks).toString("utf8");

export type InheritedEnv = () => Record<string, string | undefined>;

export function createScriptRunner(inherited: InheritedEnv): ScriptPort {
  return {
    async run(a: ScriptRunArgs): Promise<ScriptRunResult> {
      const max = a.maxOutputBytes ?? DEFAULT_MAX_BYTES;
      const proc = Bun.spawn(commandFor(a.path, a.args), {
        argv0: procName("script", procId(a.path)),
        cwd: a.cwd,
        env: { ...inherited(), ...a.env },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill("SIGTERM");
        setTimeout(() => proc.kill("SIGKILL"), KILL_GRACE_MS).unref();
      }, a.timeoutSec * 1000);
      const abort = (): void => {
        proc.kill("SIGTERM");
        setTimeout(() => proc.kill("SIGKILL"), KILL_GRACE_MS).unref();
      };
      if (a.signal?.aborted === true) abort();
      a.signal?.addEventListener("abort", abort, { once: true });
      const out = collect(proc.stdout, max);
      const err = collect(proc.stderr, max);
      const sent = (async () => {
        proc.stdin.write(a.input);
        await proc.stdin.end();
      })().then(
        () => undefined,
        () => undefined,
      );
      const code = await proc.exited;
      await sent;
      clearTimeout(timer);
      a.signal?.removeEventListener("abort", abort);
      await Promise.race([Promise.all([out.done, err.done]), new Promise((r) => setTimeout(r, DRAIN_GRACE_MS))]);
      return {
        exitCode: timedOut ? null : code,
        stdout: text(out),
        stderr: text(err),
        timedOut,
        truncated: out.truncated || err.truncated,
      };
    },
  };
}
