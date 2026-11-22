import { defineCommand } from "citty";
import type { AriseApi, WatchAddBody } from "./api.js";
import { envVar } from "./env.js";
import { flagValues } from "./script-command.js";
import { formatWatch, formatWatchRun, formatWatcherDef } from "./watch-format.js";

export function parseParamFlags(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of values) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--param expects KEY=VALUE, got "${pair}"`);
    out[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return out;
}

function sessionOf(args: { session?: unknown; here?: unknown }): string | undefined {
  if (typeof args.session === "string" && args.session !== "") return args.session;
  if (args.here !== true) return undefined;
  const id = envVar("OPENCODE_SESSION_ID");
  if (id === undefined || id === "") throw new Error("--here needs OPENCODE_SESSION_ID in the environment; pass --session <id> instead");
  return id;
}

function addBody(args: Record<string, unknown>): WatchAddBody {
  const ttl = typeof args["ttl"] === "string" && args["ttl"] !== "" ? Number(args["ttl"]) : undefined;
  if (ttl !== undefined && !(ttl > 0)) throw new Error("--ttl expects minutes");
  const session = sessionOf(args);
  const deliver = flagValues(args["deliver"]);
  return {
    watcher: String(args["watcher"]),
    params: parseParamFlags(flagValues(args["param"])),
    origin: args["agent"] === true || session !== undefined ? "agent" : "user",
    ...(ttl === undefined ? {} : { ttlMin: ttl }),
    ...(typeof args["every"] === "string" && args["every"] !== "" ? { every: args["every"] } : {}),
    ...(typeof args["quest"] === "string" && args["quest"] !== "" ? { quest: args["quest"] } : {}),
    ...(session === undefined ? {} : { session }),
    ...(deliver.length === 0 ? {} : { deliver }),
  };
}

const idArg = { id: { type: "positional", required: true, description: "watch id (prefix is enough)" } } as const;

export function watchCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "watch", description: "Start, list and stop watchers (script monitors, background or on demand)" },
    subCommands: {
      add: defineCommand({
        meta: { name: "add", description: "Start an on-demand watch of a watcher with parameters and a TTL" },
        args: {
          watcher: { type: "positional", required: true, description: "watcher id (see arise watch watchers)" },
          param: { type: "string", description: "KEY=VALUE parameter; repeatable" },
          ttl: { type: "string", description: "minutes until the watch expires (default: the watcher's ttlMin)" },
          every: { type: "string", description: "poll interval such as 30s or 2m (default: the watcher's)" },
          quest: { type: "string", description: "bind to a quest: events are queued into it, the watch stops when it ends" },
          session: { type: "string", description: "bind to an OpenCode session: events are sent into it as prompts" },
          here: { type: "boolean", description: "bind to this OpenCode session ($OPENCODE_SESSION_ID)" },
          deliver: { type: "string", description: "delivery target (local, telegram, notifier id); repeatable" },
          agent: { type: "boolean", description: "mark the watch as started by an agent" },
        },
        async run({ args }) {
          const r = await client.addWatch(addBody(args));
          console.log(`${r.created ? "started" : "already running"} ${formatWatch(r.watch)}`);
        },
      }),
      watchers: defineCommand({
        meta: { name: "watchers", description: "List the available watchers and their parameters (* = required)" },
        async run() {
          const { items } = await client.watcherDefs();
          if (!items.length) console.log("no watchers");
          items.forEach((w) => console.log(formatWatcherDef(w)));
        },
      }),
      ls: defineCommand({
        meta: { name: "ls", description: "List active watches (--all includes stopped, expired and failed)" },
        args: { all: { type: "boolean", description: "include finished watches" } },
        async run({ args }) {
          const { items } = await client.watches(args["all"] ? undefined : "active");
          if (!items.length) console.log("no watches");
          items.forEach((w) => console.log(formatWatch(w)));
        },
      }),
      rm: defineCommand({
        meta: { name: "rm", description: "Stop and remove a watch" },
        args: idArg,
        async run({ args }) {
          await client.removeWatch(args.id);
          console.log("ok");
        },
      }),
      reset: defineCommand({
        meta: { name: "reset", description: "Clear the stored state of a watch so its next run records a fresh baseline" },
        args: idArg,
        async run({ args }) {
          await client.resetWatch(args.id);
          console.log("ok");
        },
      }),
      run: defineCommand({
        meta: { name: "run", description: "Run a watch once now" },
        args: idArg,
        async run({ args }) {
          const r = await client.runWatch(args.id);
          console.log(r.run === null ? `started ${r.runId}` : formatWatchRun(r.run));
        },
      }),
      runs: defineCommand({
        meta: { name: "runs", description: "Show recent runs of a watch" },
        args: idArg,
        async run({ args }) {
          const { runs } = await client.watchRuns(args.id);
          if (!runs.length) console.log("no runs");
          runs.forEach((r) => console.log(formatWatchRun(r)));
        },
      }),
    },
  });
}
