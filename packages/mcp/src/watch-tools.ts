import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type AriseClient, formatWatch, formatWatcherDef } from "@arise/cli";

type Responder = (run: () => Promise<string>) => Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;

export async function listWatchers(client: AriseClient): Promise<string> {
  const { items } = await client.watcherDefs();
  return items.length === 0 ? "no watchers" : items.map(formatWatcherDef).join("\n");
}

export async function listWatches(client: AriseClient, all: boolean): Promise<string> {
  const { items } = await client.watches(all ? undefined : "active");
  return items.length === 0 ? "no watches" : items.map((w) => formatWatch(w)).join("\n");
}

export interface AddWatchArgs {
  watcher: string;
  params?: Record<string, string> | undefined;
  ttlMin?: number | undefined;
  every?: string | undefined;
  quest?: string | undefined;
  session?: string | undefined;
}

export async function addWatch(client: AriseClient, a: AddWatchArgs): Promise<string> {
  const r = await client.addWatch({
    watcher: a.watcher,
    params: a.params ?? {},
    origin: "agent",
    ...(a.ttlMin === undefined ? {} : { ttlMin: a.ttlMin }),
    ...(a.every === undefined ? {} : { every: a.every }),
    ...(a.quest === undefined ? {} : { quest: a.quest }),
    ...(a.session === undefined ? {} : { session: a.session }),
  });
  return `${r.created ? "started" : "already running"} ${formatWatch(r.watch)}`;
}

export async function removeWatch(client: AriseClient, id: string): Promise<string> {
  await client.removeWatch(id);
  return `removed ${id}`;
}

export function registerWatchTools(server: McpServer, client: AriseClient, respond: Responder): void {
  server.registerTool(
    "arise_watchers",
    {
      description:
        "List the watchers you can start (script monitors for MRs, pipelines, deploys, pods, logs) with their parameters (* = required)",
    },
    () => respond(() => listWatchers(client)),
  );
  server.registerTool(
    "arise_watch_list",
    {
      description: "List active watches (all=true includes stopped, expired and failed ones)",
      inputSchema: { all: z.boolean().optional() },
    },
    ({ all }) => respond(() => listWatches(client, all === true)),
  );
  server.registerTool(
    "arise_watch_add",
    {
      description:
        "Start an on-demand watch. Bind it to the quest you work for (quest) or to your own OpenCode session (session: run `echo $OPENCODE_SESSION_ID` in the shell to read it, never guess) so its events come back to you. It expires after ttlMin; remove it with arise_watch_remove when you no longer need it.",
      inputSchema: {
        watcher: z.string().min(1).describe("watcher id from arise_watchers"),
        params: z.record(z.string()).optional().describe("watcher parameters, for example {namespace: 'aqr-core-dev'}"),
        ttlMin: z.number().positive().optional().describe("minutes until the watch expires"),
        every: z.string().optional().describe("poll interval such as 30s or 2m"),
        quest: z.string().optional().describe("quest id or prefix"),
        session: z.string().optional().describe("OpenCode session id"),
      },
    },
    (a) => respond(() => addWatch(client, a)),
  );
  server.registerTool(
    "arise_watch_remove",
    { description: "Stop and remove a watch by id (a prefix is enough)", inputSchema: { id: z.string().min(4) } },
    ({ id }) => respond(() => removeWatch(client, id)),
  );
}
