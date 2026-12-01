import { defineCommand } from "citty";
import { agentConnectionExport, bundledAgentSkills, distributeAgentSkills, type AgentDistributionOptions } from "./agent-distribution.js";
import { CliError, recordResult } from "./output.js";
import { connectOpenCode } from "./agent-opencode.js";

const selectionArgs = {
  agent: { type: "string", required: true, description: "Explicit external client name; unsupported versions use manual export" },
  scope: { type: "string", required: true, description: "Explicit user or project scope" },
  dest: { type: "string", description: "Explicit absolute skill export directory inside the selected scope root" },
  apply: { type: "boolean", description: "Approve the previewed local filesystem changes" },
  approval: { type: "string", description: "Exact preview hash approved by the user; required with --apply" },
  "dry-run": { type: "boolean", description: "Preview only; never write files" },
  json: { type: "boolean", description: "Print one JSON result" },
} as const;

function printResult(result: unknown): void {
  recordResult(result);
  console.log(JSON.stringify(result));
}

function skillCommand(options: AgentDistributionOptions, operation: "install" | "verify" | "remove") {
  return defineCommand({
    meta: { name: operation, description: `${operation} offline external-agent skills; separate from daemon registry skills` },
    args: selectionArgs,
    async run({ args }) {
      const result = await distributeAgentSkills(
        options,
        {
          agent: args.agent,
          scope: args.scope,
          ...(args.dest === undefined ? {} : { dest: args.dest }),
          apply: args.apply === true,
          dryRun: args["dry-run"] === true,
          ...(args.approval === undefined ? {} : { approval: args.approval }),
        },
        operation,
      );
      printResult(result);
      if ("ok" in result && result.ok === false) process.exitCode = 1;
    },
  });
}

function connectionCommand(options: AgentDistributionOptions) {
  return defineCommand({
    meta: { name: "connect", description: "Preview an explicit version-verified config merge or print a manual descriptor" },
    args: {
      ...selectionArgs,
      config: { type: "string", description: "Explicit existing OpenCode JSON/JSONC config path" },
      "client-version": { type: "string", description: "Exact installed client version; supported OpenCode schema is 2.3.2" },
    },
    async run({ args }) {
      if (args.config !== undefined) {
        if (args.agent !== "opencode" || (args.scope !== "user" && args.scope !== "project") || args["client-version"] === undefined) {
          throw new CliError("UNSUPPORTED_CLIENT_ADAPTER", "--config requires --agent opencode, explicit scope and --client-version");
        }
        printResult(
          await connectOpenCode(options, {
            configPath: args.config,
            clientVersion: args["client-version"],
            scope: args.scope,
            apply: args.apply === true,
            dryRun: args["dry-run"] === true,
            ...(args.approval === undefined ? {} : { approval: args.approval }),
          }),
        );
        return;
      }
      if (args["client-version"] !== undefined) throw new CliError("INVALID_ARGUMENT", "--client-version requires an explicit --config");
      printResult(
        agentConnectionExport(options, {
          agent: args.agent,
          scope: args.scope,
          apply: args.apply === true,
          dryRun: args["dry-run"] === true,
        }),
      );
    },
  });
}

export function agentCommand(options: AgentDistributionOptions) {
  return defineCommand({
    meta: { name: "agent", description: "Offline external-agent setup; no daemon or provider operations" },
    subCommands: {
      connect: connectionCommand(options),
      skills: defineCommand({
        meta: { name: "skills", description: "Export the bundled external-agent skills, not inbound runtime imports" },
        subCommands: {
          list: defineCommand({
            meta: { name: "list", description: "List the offline bundled skill names and files" },
            args: { json: { type: "boolean", description: "Print one JSON result" } },
            async run() {
              const skills = await bundledAgentSkills(options);
              printResult({ skills: skills.map((skill) => ({ name: skill.name, files: Object.keys(skill.files) })) });
            },
          }),
          install: skillCommand(options, "install"),
          verify: skillCommand(options, "verify"),
          remove: skillCommand(options, "remove"),
        },
      }),
    },
  });
}
