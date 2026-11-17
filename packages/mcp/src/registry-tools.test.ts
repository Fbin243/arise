import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AriseClient } from "@arise/cli";
import { RegistryClient } from "./registry-tools.js";
import { createServer } from "./server.js";

interface Call {
  method: string;
  url: string;
  body: string | undefined;
}

function reply(url: string, method: string): { status: number; body: unknown } {
  if (url.endsWith("/api/pipelines") && method === "GET") {
    return { status: 200, body: { items: [{ id: "code-quest", source: "builtin", enabled: true, problems: [] }], problems: [] } };
  }
  if (method === "PUT" && url.includes("/api/bots/bad"))
    return { status: 422, body: { error: "validation failed", problems: ["bot bad: x"] } };
  if (method === "PUT") return { status: 200, body: { ok: true, paths: ["/h/bots/helper.yaml"] } };
  if (url.endsWith("/api/pipelines/p/run")) return { status: 200, body: { id: "abcdef123456" } };
  return { status: 200, body: {} };
}

async function connect(calls: Call[]): Promise<Client> {
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, body: init.body as string | undefined });
    const r = reply(url, method);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as never;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(new AriseClient({ baseUrl: "http://x", fetchImpl }), new RegistryClient({ baseUrl: "http://x", fetchImpl })).connect(
    a,
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

function textOf(result: unknown): string {
  return (result as { content: { text: string }[] }).content.map((c) => c.text).join("");
}

describe("registry mcp tools", () => {
  it("lists, saves and runs over HTTP", async () => {
    const calls: Call[] = [];
    const client = await connect(calls);
    expect(textOf(await client.callTool({ name: "arise_registry_list", arguments: { kind: "pipelines" } }))).toBe("code-quest [builtin]");
    const saved = await client.callTool({
      name: "arise_registry_save",
      arguments: { kind: "bots", id: "helper", raw: "model: a/b\n", system: "hi" },
    });
    expect(textOf(saved)).toBe("saved bots/helper to /h/bots/helper.yaml");
    expect(calls.at(-1)).toEqual({
      method: "PUT",
      url: "http://x/api/bots/helper?scope=user",
      body: JSON.stringify({ raw: "model: a/b\n", system: "hi" }),
    });
    const bad = await client.callTool({ name: "arise_registry_save", arguments: { kind: "bots", id: "bad", raw: "x: 1" } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("- bot bad: x");
    expect(textOf(await client.callTool({ name: "arise_pipeline_run", arguments: { id: "p", repo: "r", prompt: "go" } }))).toBe(
      "quest abcdef12 started with pipeline p",
    );
  });
});
