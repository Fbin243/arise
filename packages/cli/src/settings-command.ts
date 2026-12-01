import { createHash } from "node:crypto";
import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";
import { commandScope } from "./registry-command.js";

const scopeArgs = {
  scope: { type: "string", description: "Explicit user or project scope" },
  repo: { type: "string", description: "Registered repository for project scope" },
} as const;

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

export function settingsCommands(client: AriseApi) {
  const api = client.hc.api.config;
  return {
    get: defineCommand({
      meta: { name: "get", description: "Read scoped configuration" },
      args: scopeArgs,
      async run({ args }) {
        const query = commandScope(args.scope, args.repo, false);
        print(await unwrap(api.$get({ query })));
      },
    }),
    schema: defineCommand({
      meta: { name: "schema", description: "Read the configuration JSON schema" },
      async run() {
        print(await unwrap(api.schema.$get()));
      },
    }),
    set: defineCommand({
      meta: { name: "set", description: "Replace explicitly scoped configuration from a JSON document" },
      args: { ...scopeArgs, input: { type: "string", required: true, description: "JSON file or - containing raw or value" } },
      async run({ args }) {
        const query = commandScope(args.scope, args.repo, true);
        const input = await readInput(args.input);
        if (Object.keys(input).some((key) => key !== "raw" && key !== "value") || "raw" in input === "value" in input)
          throw new CliError("INVALID_INPUT", "Provide exactly one of raw or value");
        const json = configBody(input);
        const contentHash = createHash("sha256").update(JSON.stringify(json)).digest("hex");
        await requirePrivateConfirmation("config_replace", { ...query, contentHash });
        print(await unwrap(api.$put({ query, json })));
      },
    }),
  };
}

function configBody(input: Record<string, unknown>): { raw: string } | { value: unknown } {
  if ("value" in input) return { value: input["value"] };
  if (typeof input["raw"] !== "string") throw new CliError("INVALID_INPUT", "raw must be a string");
  return { raw: input["raw"] };
}
