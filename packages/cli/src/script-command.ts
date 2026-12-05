import { type ParseArgsConfig, parseArgs } from "node:util";
import { defineCommand } from "citty";
import type { AriseApi, ScriptTestBody, ScriptTestResult } from "./api.js";
import { scriptFileCommand } from "./definition-command.js";
import { readInput } from "./input.js";
import { CliError, jsonMode, recordResult } from "./output.js";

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

const OUTCOMES_V2 = ["success", "fail", "revise", "wait", "retry", "halt"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function present(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

export function describeStepResult(r: ScriptTestResult): string[] {
  if (r.result.kind !== "json") return [];
  const value: Record<string, unknown> = r.result.value;
  const raw = typeof value["outcome"] === "string" ? value["outcome"] : "success";
  const lines = [
    OUTCOMES_V2.includes(raw) ? `outcome: ${raw}` : `outcome: ${raw} (unknown: the step would fail; use ${OUTCOMES_V2.join(", ")})`,
  ];
  if (typeof value["detail"] === "string" && value["detail"] !== "") lines.push(`detail: ${value["detail"]}`);
  if (isRecord(value["outputs"]) && Object.keys(value["outputs"]).length > 0)
    lines.push(`outputs: ${Object.keys(value["outputs"]).join(", ")}`);
  if (isRecord(value["facts"]) && Object.keys(value["facts"]).length > 0) {
    lines.push(
      `facts: ${Object.entries(value["facts"])
        .map(([k, v]) => (v === null ? `-${k}` : k))
        .join(", ")} (needs requires: facts)`,
    );
  }
  if (Array.isArray(value["events"]) && value["events"].length > 0)
    lines.push(`events: ${value["events"].length} (needs requires: events)`);
  if (present(value["notify"])) lines.push("notify: yes (needs requires: channels)");
  if (present(value["repo"])) lines.push(`repo: ${value["repo"]} (needs requires: kernel)`);
  return lines;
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

export function repeatFlagValues(rawArgs: string[], name: string, options: ParseArgsConfig["options"] = {}): string[] {
  const parsed = parseArgs({
    args: rawArgs,
    options: { ...options, [name]: { type: "string", multiple: true } },
    allowPositionals: true,
    strict: false,
  });
  return flagValues(parsed.values[name]);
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

function inputOf(file: unknown): Promise<Record<string, unknown>> {
  return typeof file === "string" ? readInput(file) : Promise.resolve({});
}

function timeoutOf(value: unknown): { timeoutSec?: number } {
  if (value === undefined) return {};
  const timeoutSec = Number(value);
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) throw new CliError("INVALID_ARGUMENT", "--timeout must be positive finite seconds");
  return { timeoutSec };
}

async function bodyOf(args: Record<string, unknown>, rawArgs: string[]): Promise<ScriptTestBody> {
  return {
    run: String(args["path"]),
    kind: kindOf(args["kind"]),
    input: await inputOf(args["input"]),
    args: repeatFlagValues(rawArgs, "arg"),
    env: parseEnvFlags(repeatFlagValues(rawArgs, "env")),
    ...(typeof args["repo"] === "string" ? { repo: args["repo"] } : {}),
    ...timeoutOf(args["timeout"]),
  };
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
      timeout: { type: "string", description: "Positive finite timeout in seconds" },
    },
    async run({ args, rawArgs }) {
      const body = await bodyOf(args, rawArgs);
      const r = await client.testScript(body);
      recordResult(r);
      if (!r.ok) process.exitCode = 1;
      if (jsonMode()) return;
      console.log(formatScriptResult(r));
      if (body.kind === "step") for (const line of describeStepResult(r)) console.log(line);
    },
  });
  return defineCommand({
    meta: { name: "script", description: "Work with scripts" },
    subCommands: { test, file: scriptFileCommand(client) },
  });
}
