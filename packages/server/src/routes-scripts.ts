import type { Hono } from "hono";
import { DEFAULT_TIMEOUT_SEC, runScript } from "@arise/core";
import { SCRIPT_KINDS, type ScriptKind } from "@arise/sdk/protocol";
import { join } from "node:path";
import type { Engine } from "./engine.js";
import { HttpError } from "./registry-store.js";
import { jsonBody } from "./routes-registry.js";

function kindOf(v: unknown): ScriptKind {
  const found = SCRIPT_KINDS.find((k) => k === v);
  if (found === undefined) throw new HttpError(400, `kind must be one of ${SCRIPT_KINDS.join(", ")}`);
  return found;
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function stringMap(v: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(recordOf(v)).map(([k, x]) => [k, typeof x === "string" ? x : JSON.stringify(x)]));
}

export function mountScripts(api: Hono, engine: Engine): void {
  api.post("/scripts/test", async (c) => {
    const body = await jsonBody(c);
    const run = typeof body.run === "string" ? body.run.trim() : "";
    if (run === "") throw new HttpError(400, "run required");
    const kind = kindOf(body.kind);
    const repo = typeof body.repo === "string" && body.repo !== "" ? engine.repoByRef(body.repo) : undefined;
    const dirs = [
      ...(repo === undefined ? [] : [join(repo.path, ".arise", "scripts")]),
      ...(engine.home === null ? [] : [join(engine.home, "scripts")]),
    ];
    const out = await runScript(
      engine.ports.script,
      {
        run,
        args: Array.isArray(body.args) ? body.args.map(String) : [],
        env: stringMap(body.env),
        timeoutSec: typeof body.timeoutSec === "number" ? body.timeoutSec : DEFAULT_TIMEOUT_SEC,
      },
      { kind, dirs, cwd: repo?.path ?? engine.home ?? process.cwd(), home: engine.home, key: (name) => process.env[name] },
      recordOf(body.input),
    );
    return c.json({ ok: out.kind !== "failed", result: out });
  });
  api.get("/notifier-results", (c) => c.json(Object.fromEntries(engine.notifierResults)));
}
