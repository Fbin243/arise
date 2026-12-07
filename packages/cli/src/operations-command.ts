import { redactDiagnostics, unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { privateStdin } from "./input.js";
import { CliError, recordResult } from "./output.js";
import { logObservationArgs, logStreamCommand, runLogObservation } from "./stream-command.js";

export function operationsCommands(client: AriseApi) {
  const api = client.hc.api;
  const reads = {
    health: () => unwrap(api.health.$get()),
    status: () => unwrap(api.status.$get()),
  };
  return {
    system: defineCommand({
      meta: { name: "system", description: "Read daemon health and STOP state" },
      subCommands: {
        ...Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, readCommand(name, read)])),
        stop: readCommand("stop", () => client.stopAll()),
        resume: readCommand("resume", () => client.resume()),
      },
    }),
    janitor: janitorCommand(client),
    metrics: metricsCommand(client),
    logs: defineCommand({
      meta: { name: "logs", description: "Read bounded daemon logs or observe bounded NDJSON with --follow" },
      subCommands: { stream: logStreamCommand(client) },
      args: {
        ...logObservationArgs,
        tail: { type: "string", default: "200", description: "Maximum 1–5000 entries" },
      },
      async run({ args, rawArgs }) {
        if (rawArgs[0] === "stream") return;
        if (args.follow) {
          await runLogObservation(client, args);
          return;
        }
        const tail = Number(args.tail);
        if (!Number.isInteger(tail) || tail < 1 || tail > 5000) throw new CliError("INVALID_ARGUMENT", "--tail must be 1–5000");
        printResult(redactDiagnostics(await unwrap(api.logs.$get({ query: { tail: args.tail, ...logLevel(args.level) } }))));
      },
    }),
    sessions: defineCommand({
      meta: { name: "sessions", description: "Search daemon sessions" },
      args: {
        q: { type: "string", description: "Search text" },
        repo: { type: "string", description: "Repository" },
        quest: { type: "string", description: "Full quest id" },
        limit: { type: "string", default: "100", description: "Result limit" },
      },
      async run({ args }) {
        printResult(
          await unwrap(
            api.sessions.$get({
              query: {
                q: args.q,
                repo: args.repo,
                questId: args.quest,
                limit: args.limit,
              },
            }),
          ),
        );
      },
    }),
    analytics: analyticsCommand(client),
    key: keyCommands(client),
    trigger: defineCommand({
      meta: { name: "trigger", description: "Inspect compiled triggers" },
      subCommands: { compiled: readCommand("compiled", () => unwrap(api["compiled-triggers"].$get())) },
    }),
    channel: defineCommand({
      meta: { name: "channel", description: "Inspect delivery targets and results" },
      subCommands: {
        targets: readCommand("targets", () => unwrap(api["channel-targets"].$get())),
        results: readCommand("results", () => unwrap(api["channel-results"].$get())),
      },
    }),
  };
}

function logLevel(value: string | undefined): { level?: "trace" | "debug" | "info" | "warn" | "error" | "fatal" | "" } {
  if (value === undefined) return {};
  if (
    value !== "" &&
    value !== "trace" &&
    value !== "debug" &&
    value !== "info" &&
    value !== "warn" &&
    value !== "error" &&
    value !== "fatal"
  )
    throw new CliError("INVALID_ARGUMENT", "Unsupported --level");
  return { level: value };
}

function janitorCommand(client: AriseApi) {
  const api = client.hc.api.janitor;
  return defineCommand({
    meta: {
      name: "janitor",
      description: "Show the last janitor report, preview leaked resources with --dry-run, or release them with run",
    },
    args: { "dry-run": { type: "boolean", default: false, description: "Report what a run would release without changing anything" } },
    subCommands: {
      status: readCommand("status", () => unwrap(api.$get())),
      run: readCommand("run", () => unwrap(api.run.$post())),
    },
    async run({ args, rawArgs }) {
      if (rawArgs[0] === "status" || rawArgs[0] === "run") return;
      printResult(args["dry-run"] ? await unwrap(api["dry-run"].$post()) : await unwrap(api.$get()));
    },
  });
}

function metricsCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "metrics", description: "Read JSON or Prometheus metrics" },
    args: { format: { type: "string", default: "json", description: "json or prometheus" } },
    async run({ args }) {
      const format = args.format;
      if (format !== "json" && format !== "prometheus") throw new CliError("INVALID_ARGUMENT", "--format must be json or prometheus");
      const response = await client.hc.api.metrics.$get({ query: { format } });
      if (format === "json" || !response.ok) printResult(await unwrap(response));
      else printResult({ text: await response.text() });
    },
  });
}

function analyticsCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "analytics", description: "Read filtered analytics" },
    args: {
      from: { type: "string", description: "Inclusive start" },
      to: { type: "string", description: "End" },
      groupBy: { type: "string", description: "Grouping dimension" },
      repo: { type: "string", description: "Repository" },
    },
    async run({ args }) {
      printResult(
        await unwrap(client.hc.api.analytics.$get({ query: { from: args.from, to: args.to, groupBy: args.groupBy, repo: args.repo } })),
      );
    },
  });
}

function printResult(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

function readCommand(name: string, read: () => Promise<unknown>) {
  return defineCommand({
    meta: { name, description: name },
    async run() {
      printResult(await read());
    },
  });
}

function keyCommands(client: AriseApi) {
  const api = client.hc.api.keys;
  const name = { type: "positional", required: true, description: "Exact key name" } as const;
  return defineCommand({
    meta: { name: "key", description: "Manage key metadata and private stdin credentials" },
    subCommands: {
      list: readCommand("list", () => unwrap(api.$get())),
      set: defineCommand({
        meta: { name: "set", description: "Set a credential using private redirected stdin" },
        args: { name, stdin: { type: "boolean", required: true, description: "Read private stdin" } },
        async run({ args }) {
          printResult(await unwrap(api[":name"].$put({ param: { name: args.name }, json: { value: await privateStdin() } })));
        },
      }),
      delete: defineCommand({
        meta: { name: "delete", description: "Delete an exact key" },
        args: { name },
        async run({ args }) {
          printResult(await unwrap(api[":name"].$delete({ param: { name: args.name } })));
        },
      }),
    },
  });
}
