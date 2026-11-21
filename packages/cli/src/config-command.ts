import { defineCommand } from "citty";
import type { AriseClient, ConfigProblem, ValidateReport } from "./client.js";

export function formatProblem(p: ConfigProblem): string {
  return `${p.file}:${String(p.line)}:${String(p.col)}: ${p.path === "" ? "" : `${p.path} `}${p.message}`;
}

function printReport(report: ValidateReport): void {
  for (const note of report.deprecations) console.log(`warning: ${note}`);
  for (const problem of report.problems) console.log(formatProblem(problem));
  if (report.ok) console.log(`ok (${String(report.files)} files)`);
  else {
    console.log(`${String(report.problems.length)} problem(s) in ${String(report.files)} file(s)`);
    process.exitCode = 1;
  }
}

interface ScopeArgs {
  path?: string;
  repo?: string;
  scope?: string;
}

function pickScope(args: ScopeArgs): ScopeArgs {
  const out: ScopeArgs = {};
  if (typeof args.path === "string") out.path = args.path;
  if (typeof args.repo === "string") out.repo = args.repo;
  if (typeof args.scope === "string") out.scope = args.scope;
  return out;
}

const SCOPE_ARGS = {
  path: { type: "positional", required: false, description: "file or directory (default: user home and project .arise dirs)" },
  repo: { type: "string", description: "repository name or path for project scope" },
  scope: { type: "string", description: "user or project" },
} as const;

export async function runValidate(client: AriseClient, args: ScopeArgs): Promise<void> {
  printReport(await client.validateConfig(pickScope(args)));
}

export async function runInit(client: AriseClient, args: ScopeArgs): Promise<void> {
  const result = await client.initConfig(pickScope(args));
  console.log(`initialised ${result.dir} (${String(result.schemas)} schemas, ${String(result.created.length)} created)`);
  for (const created of result.created) console.log(created);
}

export function configCommand(client: AriseClient) {
  return defineCommand({
    meta: { name: "config", description: "Validate arise YAML configuration" },
    subCommands: {
      validate: defineCommand({
        meta: { name: "validate", description: "Validate config files and print positional errors" },
        args: SCOPE_ARGS,
        async run({ args }) {
          await runValidate(client, args as ScopeArgs);
        },
      }),
    },
  });
}

export function initCommand(client: AriseClient) {
  return defineCommand({
    meta: { name: "init", description: "Create configVersion 2 folders, config.yaml and editor schemas" },
    args: {
      ...SCOPE_ARGS,
      path: { type: "positional", required: false, description: "directory to initialise (default: user home or project .arise)" },
    },
    async run({ args }) {
      await runInit(client, args as ScopeArgs);
    },
  });
}
