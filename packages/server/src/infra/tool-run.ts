import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { procId, procName, resolveRefs } from "@arise/adapters";
import { spawnManaged } from "@arise/sdk/managed-process";
import { registerResource, releaseResource, resourceLedgerRoot } from "@arise/sdk";
import type { AppEnv } from "../app/env.js";
import type { Tool } from "@arise/core";

export interface ToolRun {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  argv: string[];
}

const LIMIT = 20000;

export function fillTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
}

export async function runTool(t: Tool, vars: Record<string, string>, timeoutMs = 15000, env: AppEnv): Promise<ToolRun> {
  const argv = [fillTemplate(t.command, vars), ...t.args.map((a) => fillTemplate(a, vars))];
  const dir = await mkdtemp(join(tmpdir(), "arise-tool-"));
  const ledger = resourceLedgerRoot(env.get("ARISE_HOME"));
  const ownership = registerResource(ledger, dir, { kind: "tree" });
  const started = Date.now();
  let timedOut = false;
  let terminated = true;
  try {
    const childEnv: Record<string, string | undefined> = {
      PATH: env.get("PATH") ?? "",
      HOME: env.get("HOME") ?? "",
      ARISE_HOME: env.get("ARISE_HOME"),
      ...resolveRefs(t.env, (name) => env.get(name)),
    };
    const proc = await spawnManaged(argv, {
      argv0: procName("tool", procId(argv[0] ?? "")),
      cwd: dir,
      env: childEnv,
    });
    terminated = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);
    try {
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited.then((code) => {
          terminated = true;
          return code;
        }),
      ]);
      return {
        ok: exitCode === 0 && !timedOut,
        exitCode: timedOut ? null : exitCode,
        timedOut,
        durationMs: Date.now() - started,
        stdout: stdout.slice(-LIMIT),
        stderr: stderr.slice(-LIMIT),
        argv,
      };
    } finally {
      clearTimeout(timer);
      if (!terminated) {
        proc.kill();
        await proc.exited;
        terminated = true;
      }
    }
  } catch (e) {
    return {
      ok: false,
      exitCode: null,
      timedOut,
      durationMs: Date.now() - started,
      stdout: "",
      stderr: e instanceof Error ? e.message : String(e),
      argv,
    };
  } finally {
    if (terminated) releaseResource(ledger, ownership);
  }
}
