import { readFileSync } from "node:fs";
import { defineCommand } from "citty";
import type { AriseApi, ScriptTestBody, ScriptTestResult } from "./api.js";

export function formatScriptResult(r: ScriptTestResult): string {
  switch (r.result.kind) {
    case "silent":
      return "silent: nothing would be delivered";
    case "text":
      return `text: ${r.result.text}`;
    case "json":
      return `json: ${JSON.stringify(r.result.value, null, 2)}`;
    case "failed":
      return `failed: ${r.result.detail}`;
  }
}

const KINDS = ["step", "cron", "webhook", "notify", "guardrail", "watch", "route"] as const satisfies readonly ScriptTestBody["kind"][];

function kindOf(value: unknown): ScriptTestBody["kind"] {
  const found = KINDS.find((k) => k === value);
  if (found === undefined) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
  return found;
}

export function flagValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? [value] : [];
}

export function parseEnvFlags(values: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const pair of values) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--env expects KEY=VALUE, got "${pair}"`);
    env[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return env;
}

export function scriptCommand(client: AriseApi) {
  const test = defineCommand({
    meta: { name: "test", description: "Run a script the way arise would and show how its output is read" },
    args: {
      path: { type: "positional", required: true, description: "script path, relative to ~/.arise/scripts or absolute" },
      kind: { type: "string", description: "step, cron, webhook, notify, guardrail, watch or route", default: "step" },
      input: { type: "string", description: "JSON file with the fields to send on stdin (besides protocol and kind)" },
      arg: {
        type: "string",
        description: "argument passed to the script; repeat for several (use --arg=-x for values starting with a dash)",
      },
      env: { type: "string", description: "KEY=VALUE environment entry for the script; repeatable" },
      repo: { type: "string", description: "repository name or path; also searches its .arise/scripts" },
    },
    async run({ args }) {
      const parsed: unknown = typeof args.input === "string" ? JSON.parse(readFileSync(args.input, "utf8")) : {};
      const input = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      const r = await client.testScript({
        run: String(args.path),
        kind: kindOf(args.kind),
        input,
        args: flagValues(args.arg),
        env: parseEnvFlags(flagValues(args.env)),
        ...(typeof args.repo === "string" ? { repo: args.repo } : {}),
      });
      console.log(formatScriptResult(r));
      if (!r.ok) process.exitCode = 1;
    },
  });
  return defineCommand({
    meta: { name: "script", description: "Work with scripts" },
    subCommands: { test },
  });
}
