import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const REGISTRY_KINDS = ["bots", "skills", "tools", "mcps", "pipelines", "cron", "webhooks", "notifiers"] as const;

export interface RegistryClientOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

interface EntryView {
  id: string;
  source: string;
  enabled: boolean;
  problems: string[];
}

export class RegistryClient {
  private readonly base: string;
  private readonly f: FetchLike;

  constructor(o: RegistryClientOptions = {}) {
    this.base = o.baseUrl ?? `http://127.0.0.1:${process.env.ARISE_PORT ?? 7777}`;
    this.f = o.fetchImpl ?? fetch;
  }

  async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await this.f(`${this.base}/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data: unknown = text === "" ? {} : JSON.parse(text);
    if (res.status < 200 || res.status > 299) {
      const err = data as { error?: string; problems?: string[] };
      const extra = err.problems?.length ? `\n${err.problems.map((p) => `- ${p}`).join("\n")}` : "";
      throw new Error(`${err.error ?? `HTTP ${res.status}`}${extra}`);
    }
    return data;
  }
}

function query(scope: string | undefined, repo: string | undefined): string {
  const params = new URLSearchParams();
  if (scope !== undefined) params.set("scope", scope);
  if (repo !== undefined) params.set("repo", repo);
  const s = params.toString();
  return s === "" ? "" : `?${s}`;
}

export async function listRegistry(c: RegistryClient, kind: string, repo?: string): Promise<string> {
  const data = (await c.call("GET", `/${kind}${query(undefined, repo)}`)) as { items: EntryView[] };
  if (data.items.length === 0) return `no ${kind}`;
  return data.items
    .map((e) => `${e.id} [${e.source}]${e.enabled ? "" : " disabled"}${e.problems.length > 0 ? ` (${e.problems.length} problems)` : ""}`)
    .join("\n");
}

export async function getRegistry(c: RegistryClient, kind: string, id: string, repo?: string): Promise<string> {
  return JSON.stringify(await c.call("GET", `/${kind}/${encodeURIComponent(id)}${query(undefined, repo)}`), null, 2);
}

export async function saveRegistry(
  c: RegistryClient,
  a: { kind: string; id: string; raw: string; system?: string | undefined; scope?: string | undefined; repo?: string | undefined },
): Promise<string> {
  const body = a.system === undefined ? { raw: a.raw } : { raw: a.raw, system: a.system };
  const r = (await c.call("PUT", `/${a.kind}/${encodeURIComponent(a.id)}${query(a.scope ?? "user", a.repo)}`, body)) as { paths: string[] };
  return `saved ${a.kind}/${a.id} to ${r.paths.join(", ")}`;
}

export async function testRegistry(c: RegistryClient, kind: string, id: string, repo?: string): Promise<string> {
  return JSON.stringify(await c.call("POST", `/${kind}/${encodeURIComponent(id)}/test${query(undefined, repo)}`, {}), null, 2);
}

export async function runPipeline(c: RegistryClient, id: string, repo: string, prompt: string): Promise<string> {
  const r = (await c.call("POST", `/pipelines/${encodeURIComponent(id)}/run`, { repo, prompt })) as { id: string };
  return `quest ${r.id.slice(0, 8)} started with pipeline ${id}`;
}

type Respond = (run: () => Promise<string>) => Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;

const kindShape = z
  .enum(REGISTRY_KINDS)
  .describe(
    "registry: bots, skills, tools, mcps, pipelines, cron, webhooks, or notifiers; a cron job with params, ttlMin or instances is a watch template",
  );
const repoShape = z.string().optional().describe("repo id, name or path; selects project overrides");

export function registerRegistryTools(server: McpServer, c: RegistryClient, respond: Respond): void {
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
        "Create or replace a registry entry. raw is YAML (bots, tools, mcps, pipelines, cron, webhooks, notifiers) or SKILL.md text with frontmatter (skills). Writes to ~/.arise (scope user) or <repo>/.arise (scope project). Ask the user to confirm first.",
      inputSchema: {
        kind: kindShape,
        id: z.string().min(1),
        raw: z.string(),
        system: z.string().optional().describe("bots only: system prompt"),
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
