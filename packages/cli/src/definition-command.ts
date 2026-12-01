import { readFile } from "node:fs/promises";
import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { objectValue, readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";

type Kind = "actions" | "events" | "watchers";
type Operation = "list" | "get" | "save" | "delete";
type Args = Record<string, unknown>;
interface Scope {
  scope: "user" | "project";
  repo?: string;
}
type DefinitionInput = { raw: string } | { value: Record<string, unknown> };
interface FileInput {
  content: string;
  executable: boolean;
}

function invalid(message: string): never {
  throw new CliError("INVALID_INPUT", message);
}

function required(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) invalid(`${label} must be nonempty`);
  return value;
}

function scopeOf(args: Args): Scope {
  if (args["confirm"] !== undefined) invalid("--confirm cannot bypass human approval");
  const scope = args["scope"];
  if (scope !== "user" && scope !== "project") invalid("--scope must be user or project");
  const repo = args["repo"] === undefined ? undefined : required(args["repo"], "--repo");
  if (scope === "user" && repo !== undefined) invalid("--repo requires --scope project");
  return { scope, ...(repo === undefined ? {} : { repo }) };
}

function idOf(args: Args): string {
  const id = required(args["id"], "id");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes("..")) invalid("id must be an exact basename");
  return id;
}

function kindOf(args: Args): Kind {
  const kind = args["kind"];
  if (kind !== "actions" && kind !== "events" && kind !== "watchers") invalid("--kind must be actions, events or watchers");
  return kind;
}

function limitOf(args: Args): string {
  const limit = args["limit"] ?? "100";
  if (typeof limit !== "string" || !/^[0-9]+$/.test(limit) || Number(limit) < 1 || Number(limit) > 200)
    invalid("--limit must be an integer from 1 to 200");
  return limit;
}

async function definitionInput(args: Args): Promise<DefinitionInput> {
  const input = await readInput(required(args["input"], "--input"));
  const keys = Object.keys(input);
  if (keys.length !== 1) invalid("--input requires exactly one of raw or value");
  if (keys[0] === "raw" && typeof input["raw"] === "string") return { raw: input["raw"] };
  if (keys[0] === "value") return { value: objectValue(input["value"]) };
  return invalid("--input requires raw text or a value object");
}

function checkedFile(input: Args): FileInput {
  if (Object.keys(input).length !== 2 || typeof input["content"] !== "string" || typeof input["executable"] !== "boolean")
    invalid("Script JSON requires only content string and explicit executable boolean");
  const content = input["content"];
  if (Buffer.from(content, "utf8").toString("utf8") !== content) invalid("Script content must be valid UTF-8");
  return { content, executable: input["executable"] };
}

async function fileInput(args: Args): Promise<FileInput> {
  if (args["input"] !== undefined) {
    if (args["file"] !== undefined || args["executable"] !== undefined) invalid("Use --input or --file with --executable, not both");
    return checkedFile(await readInput(required(args["input"], "--input")));
  }
  const path = required(args["file"], "--file");
  const executable = args["executable"];
  if (executable !== "true" && executable !== "false") invalid("--executable must explicitly be true or false");
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
    return checkedFile({ content, executable: executable === "true" });
  } catch (error) {
    if (error instanceof CliError) throw error;
    return invalid("Cannot read --file as UTF-8 text");
  }
}

async function executeDefinition(client: AriseApi, operation: Operation, args: Args): Promise<unknown> {
  const query = scopeOf(args);
  const kind = kindOf(args);
  const resource = client.hc.api.definitions[":kind"];
  if (operation === "list") return unwrap(resource.$get({ param: { kind }, query: { ...query, limit: limitOf(args) } }));
  const param = { kind, id: idOf(args) };
  if (operation === "get") return unwrap(resource[":id"].$get({ param, query }));
  if (operation === "save") {
    const json = await definitionInput(args);
    await requirePrivateConfirmation("definition_save", { param, query, json });
    return unwrap(resource[":id"].$put({ param, query, json }));
  }
  await requirePrivateConfirmation("definition_delete", { param, query });
  return unwrap(resource[":id"].$delete({ param, query }));
}

async function executeFile(client: AriseApi, operation: Operation, args: Args): Promise<unknown> {
  const query = scopeOf(args);
  const resource = client.hc.api["script-files"];
  if (operation === "list") return unwrap(resource.$get({ query: { ...query, limit: limitOf(args) } }));
  const param = { id: idOf(args) };
  if (operation === "get") return unwrap(resource[":id"].$get({ param, query }));
  if (operation === "save") {
    const json = await fileInput(args);
    await requirePrivateConfirmation("script_file_save", { param, query, json });
    return unwrap(resource[":id"].$put({ param, query, json }));
  }
  await requirePrivateConfirmation("script_file_delete", { param, query });
  return unwrap(resource[":id"].$delete({ param, query }));
}

function commandArgs(operation: Operation, definition: boolean) {
  return {
    scope: { type: "string", required: true, description: "Exact user or project scope" },
    repo: { type: "string", description: "Repository name or path for project scope" },
    ...(definition ? { kind: { type: "string", required: true, description: "actions, events or watchers" } as const } : {}),
    ...(operation === "list"
      ? { limit: { type: "string", description: "Maximum entries, 1 through 200", default: "100" } as const }
      : { id: { type: "positional", required: true, description: "Exact basename ID" } as const }),
    ...(operation === "save"
      ? { input: { type: "string", required: definition, description: "JSON request file, or - for stdin" } as const }
      : {}),
    ...(operation === "save" && !definition
      ? {
          file: { type: "string", description: "Local UTF-8 source file" } as const,
          executable: { type: "string", description: "Explicit true or false with --file" } as const,
        }
      : {}),
  } as const;
}

function operationCommand(client: AriseApi, operation: Operation, definition: boolean) {
  return defineCommand({
    meta: { name: operation, description: `${operation} an explicitly scoped ${definition ? "definition" : "script file"}` },
    args: commandArgs(operation, definition),
    async run({ args }) {
      const result = definition ? await executeDefinition(client, operation, args) : await executeFile(client, operation, args);
      recordResult(result);
      console.log(JSON.stringify(result));
    },
  });
}

function authoringCommand(client: AriseApi, definition: boolean) {
  return defineCommand({
    meta: { name: definition ? "definition" : "file", description: "Manage explicitly scoped authoring files over HTTP" },
    subCommands: {
      list: operationCommand(client, "list", definition),
      get: operationCommand(client, "get", definition),
      save: operationCommand(client, "save", definition),
      delete: operationCommand(client, "delete", definition),
    },
  });
}

export function definitionCommand(client: AriseApi) {
  return authoringCommand(client, true);
}

export function scriptFileCommand(client: AriseApi) {
  return authoringCommand(client, false);
}
