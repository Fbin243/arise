import { defineCommand } from "citty";
import type { AriseApi, ConfigProblem, ValidateReport } from "./api.js";
import { settingsCommands } from "./settings-command.js";

export function formatProblem(p: ConfigProblem): string {
  return `${p.file}:${String(p.line)}:${String(p.col)}: ${p.path === "" ? "" : `${p.path} `}${p.message}`;
}

function printReport(report: ValidateReport): void {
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

export async function runValidate(client: AriseApi, args: ScopeArgs): Promise<void> {
  printReport(await client.validateConfig(pickScope(args)));
}

export async function runInit(client: AriseApi, args: ScopeArgs & { model?: string }): Promise<void> {
  const result = await client.initConfig({ ...pickScope(args), ...(args.model === undefined ? {} : { model: args.model }) });
  console.log(`initialised ${result.dir} (${String(result.schemas)} schemas, ${String(result.created.length)} created)`);
  for (const created of result.created) console.log(created);
}

export function configCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "config", description: "Validate arise YAML configuration" },
    subCommands: {
      ...settingsCommands(client),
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

export function initCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "init", description: "Create configVersion 1 folders, config.yaml and editor schemas" },
    args: {
      ...SCOPE_ARGS,
      model: { type: "string", description: "default agent model (provider/model)" },
      path: { type: "positional", required: false, description: "directory to initialise (default: user home or project .arise)" },
    },
    async run({ args }) {
      await runInit(client, args as ScopeArgs);
    },
  });
}
