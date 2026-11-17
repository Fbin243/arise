import { readFileSync } from "node:fs";
import { defineCommand } from "citty";
import type { AriseClient, ScriptTestResult } from "./client.js";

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

export function scriptCommand(client: AriseClient) {
  const test = defineCommand({
    meta: { name: "test", description: "Run a script the way arise would and show how its output is read" },
    args: {
      path: { type: "positional", required: true, description: "script path, relative to ~/.arise/scripts or absolute" },
      kind: { type: "string", description: "step, cron, webhook or notify", default: "step" },
      input: { type: "string", description: "JSON file with the fields to send on stdin (besides protocol and kind)" },
      arg: { type: "string", description: "argument passed to the script" },
      repo: { type: "string", description: "repository name or path; also searches its .arise/scripts" },
    },
    async run({ args }) {
      const parsed: unknown = typeof args.input === "string" ? JSON.parse(readFileSync(args.input, "utf8")) : {};
      const input = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      const r = await client.testScript({
        run: String(args.path),
        kind: String(args.kind),
        input,
        args: typeof args.arg === "string" ? [args.arg] : [],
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
