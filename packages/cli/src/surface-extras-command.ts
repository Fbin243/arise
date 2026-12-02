import { unwrap } from "@arise/client";
import { type SubCommandsDef, defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { objectValue, readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";
import { requestInput } from "./request-input.js";

type Args = Record<string, unknown>;
type Api = AriseApi["hc"]["api"];
type RegistryTestBody = Parameters<Api["agents"][":id"]["test"]["$post"]>[0]["json"];
type PipelineRunBody = Parameters<Api["pipelines"][":id"]["run"]["$post"]>[0]["json"];
const kinds = ["agents", "skills", "tools", "mcps", "pipelines", "channels", "triggers", "cron", "webhooks"] as const;
const id = { type: "positional", required: true, description: "Exact full ID including namespace" } as const;
const repo = { type: "string", description: "Exact repository name or path" } as const;
const input = { type: "string", required: true, description: "Full JSON request file or - for stdin" } as const;

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new CliError("INVALID_INPUT", `${label} must be nonempty`);
  return value;
}

function fields(value: Args, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new CliError("INVALID_INPUT", "Unexpected input field");
}

function argumentsOf(args: Args, allowed: readonly string[]): void {
  fields(args, ["_", "json", ...allowed]);
}

function repository(args: Args): { repo?: string } {
  return args["repo"] === undefined ? {} : { repo: text(args["repo"], "--repo") };
}

function result(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

function pipelineInput(value: Args): PipelineRunBody {
  fields(value, ["repo", "prompt", "facts"]);
  return {
    repo: text(value["repo"], "repo"),
    prompt: text(value["prompt"], "prompt"),
    ...(value["facts"] === undefined ? {} : { facts: objectValue(value["facts"]) }),
  };
}

export function registryExtraCommands(client: AriseApi): SubCommandsDef {
  return {
    test: defineCommand({
      meta: { name: "test", description: "Test a registry entry; webhooks validate only, use webhook test for actual delivery" },
      args: {
        kind: { type: "positional", required: true, description: "Registry kind" },
        id,
        repo,
        input: { ...input, required: false },
      },
      async run({ args }) {
        argumentsOf(args, ["kind", "id", "repo", "input"]);
        const kind = kinds.find((item) => item === args.kind);
        if (kind === undefined) throw new CliError("INVALID_INPUT", "Unsupported registry kind");
        const param = { id: text(args.id, "id") };
        const query = repository(args);
        if (kind === "webhooks") {
          if (args.input !== undefined)
            throw new CliError("INVALID_INPUT", "Webhook registry validation has no body; use webhook test --input for actual delivery");
          await requirePrivateConfirmation("webhook_validate", { param, query });
          result(await unwrap(client.hc.api.webhooks[":id"].validate.$post({ param, query })));
          return;
        }
        const json: RegistryTestBody = args.input === undefined ? {} : await readInput(text(args.input, "--input"));
        await requirePrivateConfirmation(`registry_${kind}_test`, { param, query, json });
        result(await unwrap(client.hc.api[kind][":id"].test.$post({ param, query, json })));
      },
    }),
  };
}

export function routeExtraCommands(client: AriseApi): SubCommandsDef {
  return {
    list: defineCommand({
      meta: { name: "list", description: "List effective routes" },
      args: { repo },
      async run({ args }) {
        argumentsOf(args, ["repo"]);
        result(await unwrap(client.hc.api.routes.$get({ query: repository(args) })));
      },
    }),
    "test-input": defineCommand({
      meta: { name: "test-input", description: "Preview full request JSON; routing scripts may execute" },
      args: { input },
      async run({ args }) {
        argumentsOf(args, ["input"]);
        const json = requestInput(await readInput(text(args.input, "--input")));
        await requirePrivateConfirmation("route_test", json);
        const preview = await unwrap(client.hc.api.routes.test.$post({ json }));
        result(preview);
        if (!preview.ok) process.exitCode = 1;
      },
    }),
  };
}

export function daemonControlCommands(client: AriseApi): SubCommandsDef {
  return {
    restart: defineCommand({
      meta: { name: "restart", description: "Restart the connected daemon, not global STOP" },
      async run({ args }) {
        argumentsOf(args, []);
        await requirePrivateConfirmation("daemon_restart", {});
        result(await unwrap(client.hc.api.restart.$post()));
      },
    }),
  };
}

export function doctorExtraCommands(client: AriseApi): SubCommandsDef {
  const doctor = client.hc.api.health.doctor;
  return {
    get: defineCommand({
      meta: { name: "get", description: "Read doctor report; even cached requests may probe runtime if no report exists" },
      args: { cached: { type: "boolean", description: "Prefer cached report" } },
      async run({ args }) {
        argumentsOf(args, ["cached"]);
        const query = args.cached === true ? { cached: "1" } : {};
        await requirePrivateConfirmation("doctor_get", { query });
        result(await unwrap(doctor.$get({ query })));
      },
    }),
    scan: defineCommand({
      meta: { name: "scan", description: "Scan recovery state and runtime health" },
      async run({ args }) {
        argumentsOf(args, []);
        await requirePrivateConfirmation("doctor_scan", {});
        result(await unwrap(doctor.scan.$post()));
      },
    }),
  };
}

export function extrasCommands(client: AriseApi): SubCommandsDef {
  return {
    pipeline: defineCommand({
      meta: { name: "pipeline", description: "Explicit pipeline execution; quest submit supports optional repo" },
      subCommands: {
        run: defineCommand({
          meta: { name: "run", description: "Run exact pipeline with full repo, prompt and optional facts JSON" },
          args: { id, input },
          async run({ args }) {
            argumentsOf(args, ["id", "input"]);
            const param = { id: text(args.id, "id") };
            const json = pipelineInput(await readInput(text(args.input, "--input")));
            await requirePrivateConfirmation("pipeline_run", { param, json }, client);
            result(await unwrap(client.hc.api.pipelines[":id"].run.$post({ param, json })));
          },
        }),
      },
    }),
  };
}
