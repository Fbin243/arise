import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";
import { registryExtraCommands } from "./surface-extras-command.js";

const kinds = ["agents", "skills", "tools", "mcps", "pipelines", "channels", "triggers", "cron", "webhooks"] as const;
type Kind = (typeof kinds)[number];

function kindOf(value: string): Kind {
  const found = kinds.find((kind) => kind === value);
  if (found === undefined) throw new CliError("INVALID_ARGUMENT", "Unsupported registry kind");
  return found;
}

export function commandScope(scope: string | undefined, repo: string | undefined, mutation: boolean) {
  if (scope !== undefined && scope !== "user" && scope !== "project")
    throw new CliError("INVALID_ARGUMENT", "Scope must be user or project");
  if (mutation && scope === undefined) throw new CliError("INVALID_ARGUMENT", "Mutation requires explicit --scope");
  if (scope === "project" && !repo) throw new CliError("INVALID_ARGUMENT", "Project scope requires --repo");
  if (scope === "user" && repo !== undefined) throw new CliError("INVALID_ARGUMENT", "User scope cannot include --repo");
  return { ...(scope === undefined ? {} : { scope }), ...(repo === undefined ? {} : { repo }) };
}

const scopeArgs = {
  scope: { type: "string", description: "Explicit user or project scope" },
  repo: { type: "string", description: "Registered repository for project scope" },
} as const;
const entryArgs = {
  kind: { type: "positional", required: true, description: "Registry kind" },
  id: { type: "positional", required: true, description: "Exact entry id" },
  ...scopeArgs,
} as const;

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

export function registryCommand(client: AriseApi) {
  const api = client.hc.api;
  return defineCommand({
    meta: { name: "registry", description: "Read and author daemon-managed registry entries" },
    subCommands: {
      ...registryExtraCommands(client),
      list: defineCommand({
        meta: { name: "list", description: "List registry definitions, not operational schedules" },
        args: { kind: entryArgs.kind, repo: scopeArgs.repo },
        async run({ args }) {
          const kind = kindOf(args.kind);
          const query = args.repo === undefined ? {} : { repo: args.repo };
          if (kind === "cron" || kind === "webhooks") print(await unwrap(api.registry.entries[kind].$get({ query })));
          else print(await unwrap(api[kind].$get({ query })));
        },
      }),
      get: defineCommand({
        meta: { name: "get", description: "Read full editor document" },
        args: entryArgs,
        async run({ args }) {
          if ("system" in args) throw new CliError("INVALID_ARGUMENT", "--system is not supported by the registry GET contract");
          print(await unwrap(api[kindOf(args.kind)][":id"].$get({ param: { id: args.id }, query: { repo: args.repo } })));
        },
      }),
      save: defineCommand({
        meta: { name: "save", description: "Save raw/value editor input from JSON file or stdin" },
        args: { ...entryArgs, input: { type: "string", required: true, description: "JSON file or -" } },
        async run({ args }) {
          const query = commandScope(args.scope, args.repo, true);
          const json = await readInput(args.input);
          if ("raw" in json === "value" in json) throw new CliError("INVALID_INPUT", "Provide exactly one of raw or value");
          print(await unwrap(api[kindOf(args.kind)][":id"].$put({ param: { id: args.id }, query, json })));
        },
      }),
      ...registryChanges(client),
    },
  });
}

function registryChanges(client: AriseApi) {
  const api = client.hc.api;
  return {
    ...Object.fromEntries(
      ["enable", "disable"].map((name) => [
        name,
        defineCommand({
          meta: { name, description: `${name} an exact registry entry` },
          args: entryArgs,
          async run({ args }) {
            const query = commandScope(args.scope, args.repo, true);
            const kind = kindOf(args.kind);
            if (name === "enable") {
              const operation = kind === "cron" ? "cron_enable" : "registry_enable";
              await requirePrivateConfirmation(operation, { ...args, query }, client);
            }
            print(
              await unwrap(api[kindOf(args.kind)][":id"].$patch({ param: { id: args.id }, query, json: { enabled: name === "enable" } })),
            );
          },
        }),
      ]),
    ),
    delete: defineCommand({
      meta: { name: "delete", description: "Delete an exact scoped entry" },
      args: entryArgs,
      async run({ args }) {
        const query = commandScope(args.scope, args.repo, true);
        await requirePrivateConfirmation("registry_delete", { ...args, query });
        print(await unwrap(api[kindOf(args.kind)][":id"].$delete({ param: { id: args.id }, query })));
      },
    }),
  };
}

export function schemaCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "schema", description: "Read daemon schema catalog" },
    subCommands: {
      list: defineCommand({
        meta: { name: "list", description: "List schemas" },
        async run() {
          print(await unwrap(client.hc.api.registry.schemas.$get()));
        },
      }),
      get: defineCommand({
        meta: { name: "get", description: "Read a schema" },
        args: { concept: { type: "positional", required: true, description: "Schema concept" } },
        async run({ args }) {
          print(await client.registrySchema(args.concept));
        },
      }),
    },
  });
}
