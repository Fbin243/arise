import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ApiClient, unwrap } from "@arise/client";
import { z } from "zod";

export const REGISTRY_KINDS = ["agents", "skills", "tools", "mcps", "pipelines", "cron", "webhooks", "channels"] as const;

type Kind = (typeof REGISTRY_KINDS)[number];
type Listed = Exclude<Kind, "cron" | "webhooks">;

interface EntryView {
  id: string;
  source: string;
  enabled: boolean;
  problems: string[];
}

async function listItems(api: ApiClient, kind: Kind, repo: string | undefined): Promise<EntryView[]> {
  const query = repo === undefined ? {} : { repo };
  if (kind === "cron") return (await unwrap(api.api.cron.$get())).items;
  if (kind === "webhooks") return (await unwrap(api.api.webhooks.$get())).items;
  return (await unwrap(api.api[kind].$get({ query }))).items;
}

export async function listRegistry(api: ApiClient, kind: Kind, repo?: string): Promise<string> {
  const items = await listItems(api, kind, repo);
  if (items.length === 0) return `no ${kind}`;
  return items
    .map((e) => `${e.id} [${e.source}]${e.enabled ? "" : " disabled"}${e.problems.length > 0 ? ` (${e.problems.length} problems)` : ""}`)
    .join("\n");
}

export async function getRegistry(api: ApiClient, kind: Kind, id: string, repo?: string): Promise<string> {
  const query = repo === undefined ? {} : { repo };
  return JSON.stringify(await unwrap(api.api[kind][":id"].$get({ param: { id }, query })), null, 2);
}

export async function saveRegistry(
  api: ApiClient,
  a: { kind: Kind; id: string; raw: string; system?: string | undefined; scope?: string | undefined; repo?: string | undefined },
): Promise<string> {
  const json = a.system === undefined ? { raw: a.raw } : { raw: a.raw, system: a.system };
  const query = { scope: a.scope ?? "user", ...(a.repo === undefined ? {} : { repo: a.repo }) };
  const saved = await unwrap(api.api[a.kind][":id"].$put({ param: { id: a.id }, query, json }));
  return `saved ${a.kind}/${a.id} to ${saved.paths.join(", ")}`;
}

export async function testRegistry(api: ApiClient, kind: Kind, id: string, repo?: string): Promise<string> {
  if (kind === "webhooks") return JSON.stringify(await unwrap(api.api.webhooks[":id"].test.$post({ param: { id }, json: {} })), null, 2);
  const query = repo === undefined ? {} : { repo };
  const route: Listed | "cron" = kind;
  return JSON.stringify(await unwrap(api.api[route][":id"].test.$post({ param: { id }, query, json: {} })), null, 2);
}

export async function runPipeline(api: ApiClient, id: string, repo: string, prompt: string): Promise<string> {
  const r = await unwrap(api.api.pipelines[":id"].run.$post({ param: { id }, json: { repo, prompt } }));
  return `quest ${r.id.slice(0, 8)} started with pipeline ${id}`;
}

type Respond = (run: () => Promise<string>) => Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;

const kindShape = z
  .enum(REGISTRY_KINDS)
  .describe(
    "registry: agents, skills, tools, mcps, pipelines, cron, webhooks, or channels; a cron job with params, ttlMin or instances is a watch template",
  );
const repoShape = z.string().optional().describe("repo id, name or path; selects project overrides");

export function registerRegistryTools(server: McpServer, c: ApiClient, respond: Respond): void {
  server.registerTool(
    "arise_registry_list",
    {
      description: "List entries of an arise registry with source, enabled flag and problem count",
      inputSchema: { kind: kindShape, repo: repoShape },
    },
    ({ kind, repo }) => respond(() => listRegistry(c, kind, repo)),
  );
  server.registerTool(
    "arise_registry_get",
    {
      description: "Get one registry entry: resolved value, source files and problems",
      inputSchema: { kind: kindShape, id: z.string().min(1), repo: repoShape },
    },
    ({ kind, id, repo }) => respond(() => getRegistry(c, kind, id, repo)),
  );
  server.registerTool(
    "arise_registry_save",
    {
      description:
        "Create or replace a registry entry. raw is YAML (agents, tools, mcps, pipelines, cron, webhooks, channels) or SKILL.md text with frontmatter (skills). Writes to ~/.arise (scope user) or <repo>/.arise (scope project). Ask the user to confirm first.",
      inputSchema: {
        kind: kindShape,
        id: z.string().min(1),
        raw: z.string(),
        system: z.string().optional().describe("agents only: system prompt"),
        scope: z.enum(["user", "project"]).optional(),
        repo: repoShape,
      },
    },
    (a) => respond(() => saveRegistry(c, a)),
  );
  server.registerTool(
    "arise_registry_test",
    {
      description: "Test a registry entry: validate a pipeline and show its DAG, render a bot, parse a skill, run a tool, probe an MCP",
      inputSchema: { kind: kindShape, id: z.string().min(1), repo: repoShape },
    },
    ({ kind, id, repo }) => respond(() => testRegistry(c, kind, id, repo)),
  );
  server.registerTool(
    "arise_pipeline_run",
    {
      description: "Start a quest with a given pipeline",
      inputSchema: { id: z.string().min(1), repo: z.string().min(1), prompt: z.string().min(1) },
    },
    ({ id, repo, prompt }) => respond(() => runPipeline(c, id, repo, prompt)),
  );
}
