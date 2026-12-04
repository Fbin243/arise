import { unwrap } from "@arise/client";
import { type SubCommandsDef, defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { readInput } from "./input.js";
import { CliError, recordResult } from "./output.js";
import { workdirExtraCommands } from "./workdir-extra-command.js";

const id = { type: "positional", required: true, description: "Exact full quest id" } as const;
const notify = { type: "boolean", description: "Tell the quest's agent what was restored" } as const;

function print(data: unknown): void {
  recordResult(data);
  console.log(JSON.stringify(data));
}

function contextOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 50) throw new CliError("INVALID_ARGUMENT", "Expected --context 0..50");
  return parsed;
}

function listOf(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return items.length === 0 ? undefined : items;
}

function rejection(body: Record<string, unknown>): CliError {
  const message = typeof body["error"] === "string" ? body["error"] : "restore was refused";
  if (body["needsConfirm"] === true) {
    const deletes = Array.isArray(body["deletes"]) ? body["deletes"].join(", ") : "";
    return new CliError("NEEDS_CONFIRM", `restoring deletes ${deletes}; rerun with --yes`, body);
  }
  if (body["needsPause"] === true) return new CliError("NEEDS_PAUSE", `${message}; run arise pause first`, body);
  return new CliError("CONFLICT", message, body);
}

interface Settled {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

async function settle<Res extends Settled>(res: Promise<Res>): Promise<unknown> {
  const settled = await res;
  if (settled.status !== 409) return unwrap(settled);
  const body: unknown = await settled.json();
  throw rejection(typeof body === "object" && body !== null && !Array.isArray(body) ? Object.fromEntries(Object.entries(body)) : {});
}

export function questWorkdirCommands(client: AriseApi): SubCommandsDef {
  const api = client.hc.api.quests[":id"].workdir;
  return {
    changes: defineCommand({
      meta: { name: "changes", description: "List files the quest changed against its base" },
      args: { id, range: { type: "string", description: "Recorded step range id" } },
      async run({ args }) {
        print(await unwrap(api.changes.$get({ param: { id: args.id }, query: { range: args.range } })));
      },
    }),
    tree: defineCommand({
      meta: { name: "tree", description: "List one folder of the quest's workdir" },
      args: { id, path: { type: "string", default: "", description: "Folder relative to the workdir" } },
      async run({ args }) {
        print(await unwrap(api.tree.$get({ param: { id: args.id }, query: { path: args.path } })));
      },
    }),
    diff: defineCommand({
      meta: { name: "diff", description: "Show one file's diff against the quest's base" },
      args: {
        id,
        path: { type: "string", required: true, description: "File relative to the workdir" },
        from: { type: "string", description: "Previous path of a renamed file" },
        context: { type: "string", description: "Context lines 0..50" },
        ws: { type: "boolean", description: "Ignore whitespace changes" },
        range: { type: "string", description: "Recorded step range id" },
      },
      async run({ args }) {
        const context = contextOf(args.context);
        const query = {
          path: args.path,
          range: args.range,
          ws: args.ws === true ? ("1" as const) : ("0" as const),
          ...(args.from === undefined ? {} : { from: args.from }),
          ...(context === undefined ? {} : { context: String(context) }),
        };
        print(await unwrap(api.diff.$get({ param: { id: args.id }, query })));
      },
    }),
    file: defineCommand({
      meta: { name: "file", description: "Read one file from the workdir, the last save or the base" },
      args: {
        id,
        path: { type: "string", required: true, description: "File relative to the workdir" },
        rev: { type: "string", default: "work", description: "work, head or base" },
        range: { type: "string", description: "Recorded step range id" },
      },
      async run({ args }) {
        const rev = args.rev;
        if (rev !== "work" && rev !== "head" && rev !== "base") throw new CliError("INVALID_ARGUMENT", "Expected --rev work, head or base");
        print(await unwrap(api.file.$get({ param: { id: args.id }, query: { path: args.path, rev, range: args.range } })));
      },
    }),
    snapshots: defineCommand({
      meta: { name: "snapshots", description: "List restore snapshots that can be undone" },
      args: { id },
      async run({ args }) {
        print(await unwrap(api.snapshots.$get({ param: { id: args.id } })));
      },
    }),
    ...workdirWrites(client),
    ...workdirExtraCommands(client),
  };
}

interface RevertArgs {
  path?: string | undefined;
  to: string;
  hunks?: string | undefined;
  context?: string | undefined;
  notify?: boolean | undefined;
  yes?: boolean | undefined;
}

function targetOf(value: string): "head" | "base" {
  if (value === "head" || value === "base") return value;
  throw new CliError("INVALID_ARGUMENT", "Expected --to head or base");
}

function revertBody(args: RevertArgs) {
  const to = targetOf(args.to);
  const paths = listOf(args.path);
  if (paths === undefined) throw new CliError("INVALID_ARGUMENT", "Pass --path or --input");
  const hunks = listOf(args.hunks);
  const context = contextOf(args.context);
  return {
    files: paths.map((path) => ({ path })),
    to,
    ...(hunks === undefined ? {} : { hunks }),
    ...(context === undefined ? {} : { context }),
    notify: args.notify === true,
    confirm: args.yes === true,
  };
}

function workdirWrites(client: AriseApi): SubCommandsDef {
  const api = client.hc.api.quests[":id"].workdir;
  return {
    revert: defineCommand({
      meta: { name: "revert", description: "Restore files or hunks; a snapshot makes it undoable" },
      args: {
        id,
        path: { type: "string", description: "Comma-separated files relative to the workdir" },
        to: { type: "string", default: "base", description: "base (drop the quest's change) or head (drop unsaved edits)" },
        hunks: { type: "string", description: "Comma-separated hunk ids of a single file (base only)" },
        context: { type: "string", description: "Context lines the hunk ids were read with" },
        input: { type: "string", description: "Full revert JSON file or - for stdin" },
        notify,
        yes: { type: "boolean", description: "Confirm deleting files that the target does not have" },
      },
      async run({ args }) {
        const json = args.input === undefined ? revertBody(args) : await readInput(args.input);
        print(await settle(api.revert.$post({ param: { id: args.id }, json: json as ReturnType<typeof revertBody> })));
      },
    }),
    undo: defineCommand({
      meta: { name: "undo", description: "Undo a restore from its snapshot" },
      args: { id, snapshot: { type: "string", required: true, description: "Snapshot id from the revert result" }, notify },
      async run({ args }) {
        print(await settle(api.undo.$post({ param: { id: args.id }, json: { snapshot: args.snapshot, notify: args.notify === true } })));
      },
    }),
  };
}
