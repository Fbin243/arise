import { unwrap } from "@arise/client";
import { type SubCommandsDef, defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { controlKeys, controlRepo, controlResult, controlSafety, controlScope, controlText } from "./control-command.js";
import { objectValue, readInput } from "./input.js";
import { CliError, requirePrivateConfirmation } from "./output.js";

type Args = Record<string, unknown>;
type GuardOperation = "list" | "get" | "save" | "enable" | "disable" | "delete" | "test";
type HookOperation = "list" | "deliveries" | "validate" | "test";
type GuardTest = Parameters<AriseApi["hc"]["api"]["guardrails"][":id"]["test"]["$post"]>[0]["json"];

const id = { type: "positional", required: true, description: "Exact ID, including pack namespace when supported" } as const;
const repo = { type: "string", description: "Exact repository name or path" } as const;
const input = { type: "string", required: true, description: "Full JSON request file or - for stdin" } as const;
const scope = { type: "string", required: true, description: "Explicit user or project scope" } as const;

function guardInput(value: Args): Args {
  controlKeys(value, ["raw", "value"]);
  if (Object.keys(value).length !== 1) throw new CliError("INVALID_INPUT", "Supply exactly one of raw or value");
  if ("value" in value) return { value: objectValue(value["value"]) };
  if (typeof value["raw"] !== "string") throw new CliError("INVALID_INPUT", "raw must be a string");
  return value;
}

function testInput(value: Args): GuardTest {
  controlKeys(value, ["point", "input", "labels"]);
  const point = value["point"];
  if (point !== undefined && typeof point !== "string") throw new CliError("INVALID_INPUT", "point must be a string");
  const labels = value["labels"] === undefined ? undefined : objectValue(value["labels"]);
  const entries = Object.entries(labels ?? {});
  if (entries.some(([, label]) => typeof label !== "string")) throw new CliError("INVALID_INPUT", "labels must contain strings");
  return {
    ...(point === undefined ? {} : { point }),
    ...(value["input"] === undefined ? {} : { input: objectValue(value["input"]) }),
    ...(labels === undefined ? {} : { labels: Object.fromEntries(entries.map(([key, label]) => [key, String(label)])) }),
  };
}

async function guardRun(client: AriseApi, operation: GuardOperation, args: Args): Promise<unknown> {
  controlSafety(args);
  if ((operation === "list" || operation === "get" || operation === "test") && args["scope"] !== undefined)
    throw new CliError("INVALID_INPUT", "This guardrail route selects effective definitions by --repo, not --scope");
  const resource = client.hc.api.guardrails;
  const query = controlRepo(args);
  if (operation === "list") return unwrap(resource.$get({ query }));
  const param = { id: controlText(args["id"], "id") };
  if (operation === "get") return unwrap(resource[":id"].$get({ param, query }));
  if (operation === "test") {
    const json = testInput(await readInput(controlText(args["input"], "--input")));
    await requirePrivateConfirmation("guardrail_test", { param, query, json });
    return unwrap(resource[":id"].test.$post({ param, query, json }));
  }
  const target = controlScope(args);
  if (operation === "save") {
    const json = guardInput(await readInput(controlText(args["input"], "--input")));
    await requirePrivateConfirmation("guardrail_save", { param, query: target, json });
    return unwrap(resource[":id"].$put({ param, query: target, json }));
  }
  if (operation === "delete") {
    await requirePrivateConfirmation("guardrail_delete", { param, query: target });
    return unwrap(resource[":id"].$delete({ param, query: target }));
  }
  const json = { enabled: operation === "enable" };
  await requirePrivateConfirmation(`guardrail_${operation}`, { param, query: target, json });
  return unwrap(resource[":id"].$patch({ param, query: target, json }));
}

function guardCommand(client: AriseApi, operation: GuardOperation) {
  const mutation = operation === "save" || operation === "enable" || operation === "disable" || operation === "delete";
  return defineCommand({
    meta: { name: operation, description: `${operation} guardrails over HTTP` },
    args: {
      repo,
      ...(operation === "list" ? {} : { id }),
      ...(mutation ? { scope } : {}),
      ...(operation === "save" || operation === "test" ? { input } : {}),
    },
    async run({ args }) {
      controlResult(await guardRun(client, operation, args));
    },
  });
}

function hookBody(value: Args) {
  controlKeys(value, ["payload", "headers"]);
  return {
    ...("payload" in value ? { payload: value["payload"] } : {}),
    ...(value["headers"] === undefined ? {} : { headers: objectValue(value["headers"]) }),
  };
}

async function hookRun(client: AriseApi, operation: HookOperation, args: Args): Promise<unknown> {
  controlSafety(args);
  if (args["scope"] !== undefined || (operation !== "validate" && args["repo"] !== undefined))
    throw new CliError("INVALID_INPUT", "This webhook route does not support the supplied scope/repo selector");
  const resource = client.hc.api.webhooks;
  if (operation === "list") return unwrap(resource.$get());
  const param = { id: controlText(args["id"], "id") };
  if (operation === "deliveries") {
    const limit = controlText(args["limit"], "--limit");
    if (!/^[0-9]+$/.test(limit) || Number(limit) < 1 || Number(limit) > 200)
      throw new CliError("INVALID_INPUT", "--limit must be an integer from 1 to 200");
    return unwrap(resource[":id"].deliveries.$get({ param, query: { limit } }));
  }
  if (operation === "validate") {
    const query = controlRepo(args);
    await requirePrivateConfirmation("webhook_validate", { param, query });
    return unwrap(resource[":id"].validate.$post({ param, query }));
  }
  const json = hookBody(await readInput(controlText(args["input"], "--input")));
  await requirePrivateConfirmation("webhook_test", { param, json });
  return unwrap(resource[":id"].test.$post({ param, json }));
}

function hookCommand(client: AriseApi, operation: HookOperation) {
  return defineCommand({
    meta: { name: operation, description: `${operation} webhooks over HTTP` },
    args: {
      ...(operation === "list" ? {} : { id }),
      ...(operation === "validate" ? { repo } : {}),
      ...(operation === "test" ? { input } : {}),
      ...(operation === "deliveries" ? { limit: { type: "string", default: "20", description: "Maximum 1–200 deliveries" } as const } : {}),
    },
    async run({ args }) {
      controlResult(await hookRun(client, operation, args));
    },
  });
}

export function controlCommands(client: AriseApi): SubCommandsDef {
  return {
    guardrail: defineCommand({
      meta: { name: "guardrail", description: "Inspect, edit and test guardrails" },
      subCommands: {
        list: guardCommand(client, "list"),
        get: guardCommand(client, "get"),
        save: guardCommand(client, "save"),
        enable: guardCommand(client, "enable"),
        disable: guardCommand(client, "disable"),
        delete: guardCommand(client, "delete"),
        test: guardCommand(client, "test"),
      },
    }),
    webhook: defineCommand({
      meta: { name: "webhook", description: "Inspect, validate and test webhooks" },
      subCommands: {
        list: hookCommand(client, "list"),
        deliveries: hookCommand(client, "deliveries"),
        validate: hookCommand(client, "validate"),
        test: hookCommand(client, "test"),
      },
    }),
  };
}
