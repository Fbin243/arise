import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { objectValue, readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";
import { commandScope } from "./registry-command.js";

const scopeArgs = {
  scope: { type: "string", required: true, description: "Explicit user or project scope" },
  repo: { type: "string", description: "Registered repository for project scope" },
} as const;
const idArg = { id: { type: "positional", required: true, description: "Exact id" } } as const;
const inputArg = { input: { type: "string", required: true, description: "HTTP JSON body file or - for private stdin" } } as const;

function printResult(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

function exactSegment(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) || id.includes(".."))
    throw new CliError("INVALID_ARGUMENT", "Expected an exact safe id, not an encoded path or prefix");
  return id;
}

function packParam(id: string) {
  const parts = id.split("/");
  const owner = parts[0];
  const name = parts[1];
  if (parts.length !== 2 || owner === undefined || name === undefined)
    throw new CliError("INVALID_ARGUMENT", "Pack id must be exactly owner/name");
  return { owner: exactSegment(owner), name: exactSegment(name) };
}

function viewQuery(scope: string | undefined, repo: string | undefined) {
  const query = commandScope(scope, repo, true);
  return query.repo === undefined ? {} : { repo: query.repo };
}

function inputBody(path: string): Promise<Record<string, unknown>> {
  return readInput(path);
}

function keysOnly(body: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(body).some((key) => !keys.includes(key))) throw new CliError("INVALID_INPUT", "Unexpected HTTP body field");
}

function settingsBody(body: Record<string, unknown>) {
  keysOnly(body, ["enabled", "config"]);
  const enabled = body["enabled"];
  const config = body["config"];
  if (enabled !== undefined && typeof enabled !== "boolean") throw new CliError("INVALID_INPUT", "enabled must be boolean");
  if (enabled === undefined && config === undefined) throw new CliError("INVALID_INPUT", "Provide enabled or config");
  return {
    ...(enabled === undefined ? {} : { enabled }),
    ...(config === undefined ? {} : { config: objectValue(config) }),
  };
}

function tokenBody(body: Record<string, unknown>, install: boolean) {
  keysOnly(body, install ? ["token", "confirm"] : ["token"]);
  const token = body["token"];
  const confirm = body["confirm"];
  if (typeof token !== "string" || token.trim() === "" || token.length > 4096)
    throw new CliError("INVALID_INPUT", "A bounded review token is required");
  if (install && (typeof confirm !== "string" || confirm.trim() === "" || confirm.length > 4096))
    throw new CliError("INVALID_INPUT", "Installation requires the server review confirmation");
  return { token, ...(typeof confirm === "string" ? { confirm } : {}) };
}

function packReviews(client: AriseApi) {
  const api = client.hc.api.packs;
  return {
    inspect: defineCommand({
      meta: { name: "inspect", description: "Review a pack source without installing" },
      args: { source: { type: "positional", required: true, description: "Explicit pack source" }, ...scopeArgs },
      async run({ args }) {
        const json = { source: args.source, ...commandScope(args.scope, args.repo, true) };
        await requirePrivateConfirmation("pack_inspect", { json });
        printResult(await unwrap(api.inspect.$post({ json })));
      },
    }),
    "update-review": defineCommand({
      meta: { name: "update-review", description: "Review an exact pack update without installing" },
      args: { ...idArg, ...scopeArgs },
      async run({ args }) {
        packParam(args.id);
        const json = { id: args.id, ...commandScope(args.scope, args.repo, true) };
        await requirePrivateConfirmation("pack_update_review", { json });
        printResult(await unwrap(api.update.$post({ json })));
      },
    }),
    "restore-review": defineCommand({
      meta: { name: "restore-review", description: "Review locked packs without installing" },
      args: scopeArgs,
      async run({ args }) {
        const json = commandScope(args.scope, args.repo, true);
        await requirePrivateConfirmation("pack_restore_review", { json });
        printResult(await unwrap(api.restore.$post({ json })));
      },
    }),
  };
}

function packPhases(client: AriseApi) {
  const api = client.hc.api.packs;
  return {
    install: defineCommand({
      meta: { name: "install", description: "Install one previously reviewed content-bound token" },
      args: inputArg,
      async run({ args }) {
        const body = tokenBody(await inputBody(args.input), true);
        if (body.confirm === undefined) throw new CliError("INVALID_INPUT", "confirm is required");
        const json = { token: body.token, confirm: body.confirm };
        await requirePrivateConfirmation("pack_install", { json });
        printResult(await unwrap(api.install.$post({ json })));
      },
    }),
    cancel: defineCommand({
      meta: { name: "cancel", description: "Cancel one review token without installing" },
      args: inputArg,
      async run({ args }) {
        const json = { token: tokenBody(await inputBody(args.input), false).token };
        await requirePrivateConfirmation("pack_cancel", { json });
        printResult(await unwrap(api.cancel.$post({ json })));
      },
    }),
  };
}

export function packSurfaceCommands(client: AriseApi) {
  const api = client.hc.api.packs[":owner"][":name"];
  return {
    ...packReviews(client),
    ...packPhases(client),
    get: defineCommand({
      meta: { name: "get", description: "Get an exact scoped owner/name pack" },
      args: { ...idArg, ...scopeArgs },
      async run({ args }) {
        printResult(await unwrap(api.$get({ param: packParam(args.id), query: viewQuery(args.scope, args.repo) })));
      },
    }),
    "settings-set": defineCommand({
      meta: { name: "settings-set", description: "Set the full scoped pack settings body" },
      args: { ...idArg, ...scopeArgs, ...inputArg },
      async run({ args }) {
        const param = packParam(args.id);
        const query = commandScope(args.scope, args.repo, true);
        const json = settingsBody(await inputBody(args.input));
        await requirePrivateConfirmation("pack_settings_set", { param, query, json });
        printResult(await unwrap(api.settings.$put({ param, query, json })));
      },
    }),
  };
}

function integrationChanges(client: AriseApi) {
  const api = client.hc.api.integrations[":id"];
  const toggle = (enabled: boolean) =>
    defineCommand({
      meta: { name: enabled ? "enable" : "disable", description: "Set exact scoped integration enabled state" },
      args: { ...idArg, ...scopeArgs },
      async run({ args }) {
        const param = { id: exactSegment(args.id) };
        const query = commandScope(args.scope, args.repo, true);
        const json = { enabled };
        await requirePrivateConfirmation(enabled ? "integration_enable" : "integration_disable", { param, query, json });
        printResult(await unwrap(api.$patch({ param, query, json })));
      },
    });
  return {
    enable: toggle(true),
    disable: toggle(false),
    "config-set": defineCommand({
      meta: { name: "config-set", description: "Set scoped integration configuration using a full value JSON body" },
      args: { ...idArg, ...scopeArgs, ...inputArg },
      async run({ args }) {
        const param = { id: exactSegment(args.id) };
        const query = commandScope(args.scope, args.repo, true);
        const body = await inputBody(args.input);
        keysOnly(body, ["value"]);
        const json = { value: objectValue(body["value"]) };
        await requirePrivateConfirmation("integration_config_set", { param, query, json });
        printResult(await unwrap(api.config.$put({ param, query, json })));
      },
    }),
  };
}

export function integrationSurfaceCommands(client: AriseApi) {
  const api = client.hc.api.integrations;
  return {
    ...integrationChanges(client),
    list: defineCommand({
      meta: { name: "list", description: "List scoped integration definitions and runtime views" },
      args: scopeArgs,
      async run({ args }) {
        printResult(await unwrap(api.$get({ query: viewQuery(args.scope, args.repo) })));
      },
    }),
    get: defineCommand({
      meta: { name: "get", description: "Get an exact scoped integration" },
      args: { ...idArg, ...scopeArgs },
      async run({ args }) {
        printResult(await unwrap(api[":id"].$get({ param: { id: exactSegment(args.id) }, query: viewQuery(args.scope, args.repo) })));
      },
    }),
  };
}
