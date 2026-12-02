import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";

const idArg = { id: { type: "positional", required: true, description: "Exact watch id" } } as const;

function exactId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) || id.includes(".."))
    throw new CliError("INVALID_ARGUMENT", "Expected an exact safe watch id");
  return id;
}

function watchId(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw new CliError("INVALID_ARGUMENT", "Use the full watch UUID, not a prefix");
  return id;
}

function positive(value: string, label: string): number {
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number) || number <= 0)
    throw new CliError("INVALID_ARGUMENT", `${label} must be a finite positive number`);
  return number;
}

function statusOf(value: string | undefined): "active" | "stopped" | "expired" | "failed" | undefined {
  if (value === undefined || value === "active" || value === "stopped" || value === "expired" || value === "failed") return value;
  throw new CliError("INVALID_ARGUMENT", "status must be active, stopped, expired or failed");
}

function printResult(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

function watchViews(client: AriseApi) {
  const api = client.hc.api.watches;
  return {
    list: defineCommand({
      meta: { name: "list", description: "List watches with exact status, quest and watcher filters" },
      args: {
        status: { type: "string", description: "active, stopped, expired or failed" },
        quest: { type: "string", description: "Exact quest id" },
        watcher: { type: "string", description: "Exact watcher id" },
      },
      async run({ args }) {
        const status = statusOf(args.status);
        const query = {
          ...(status === undefined ? {} : { status }),
          ...(args.quest === undefined ? {} : { quest: exactId(args.quest) }),
          ...(args.watcher === undefined ? {} : { watcher: exactId(args.watcher) }),
        };
        printResult(await unwrap(api.$get({ query })));
      },
    }),
    get: defineCommand({
      meta: { name: "get", description: "Get an exact watch" },
      args: idArg,
      async run({ args }) {
        printResult(await unwrap(api[":id"].$get({ param: { id: watchId(args.id) } })));
      },
    }),
    history: defineCommand({
      meta: { name: "history", description: "Get bounded recent watch runs" },
      args: { ...idArg, limit: { type: "string", default: "50", description: "Maximum runs, 1..500" } },
      async run({ args }) {
        const limit = positive(args.limit, "limit");
        if (!Number.isInteger(limit) || limit > 500) throw new CliError("INVALID_ARGUMENT", "limit must be an integer from 1 to 500");
        printResult(await unwrap(api[":id"].runs.$get({ param: { id: watchId(args.id) }, query: { limit: String(limit) } })));
      },
    }),
  };
}

export function watchSurfaceCommands(client: AriseApi) {
  return {
    ...watchViews(client),
    resume: defineCommand({
      meta: { name: "resume", description: "Resume an exact watch after trusted approval" },
      args: { ...idArg, ttl: { type: "string", description: "Minutes until expiry (server default: 120)" } },
      async run({ args }) {
        const param = { id: watchId(args.id) };
        const json = args.ttl === undefined ? {} : { ttlMin: positive(args.ttl, "ttl") };
        await requirePrivateConfirmation("watch_resume", { param, json }, client);
        printResult(await unwrap(client.hc.api.watches[":id"].resume.$post({ param, json })));
      },
    }),
  };
}
