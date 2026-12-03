import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createApiClient, createConnectionFetch } from "../../packages/client/src/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../packages/mcp/src/server.js";
import type { ServerOptions } from "../../packages/mcp/src/tools.js";
import type { OnboardingFixture } from "./agent-onboarding.js";

export function workflowObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected a workflow JSON object");
  return Object.fromEntries(Object.entries(value));
}

export async function workflowMcp(fixture: OnboardingFixture, options: ServerOptions = {}) {
  const origin = `http://127.0.0.1:${fixture.port}`;
  const calls: { method: string; path: string }[] = [];
  const fetcher = createConnectionFetch(
    { baseUrl: origin, origin },
    async () => (await readFile(join(fixture.ariseHome, "state/api-token"), "utf8")).trim(),
    async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      calls.push({ method: init?.method ?? "GET", path });
      return fetch(input, init);
    },
  );
  const server = createServer(createApiClient(origin, fetcher), { ...options, target: origin });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "isolated-workflow-fixture", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server, calls, origin };
}

export async function workflowData(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, { signal: AbortSignal.timeout(15000) });
  if (result.isError === true) throw new Error(`Workflow fixture operation ${name} failed: ${JSON.stringify(result.structuredContent)}`);
  return workflowObject(workflowObject(result.structuredContent)["data"]);
}

export async function completedWorkflow(client: Client, id: string) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const result = await workflowData(client, "arise_quest_get", { id });
    if (result["stage"] === "done") return result;
    if (result["status"] === "terminated") throw new Error("Deterministic skill example terminated");
    await Bun.sleep(25);
  }
  throw new Error("Deterministic skill example exceeded its observation deadline");
}

export async function workflowCli(fixture: OnboardingFixture, args: string[]) {
  const child = Bun.spawn([...fixture.command, ...args, "--json"], {
    cwd: join(fixture.root, "cwd"),
    env: fixture.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30000,
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, code };
}
