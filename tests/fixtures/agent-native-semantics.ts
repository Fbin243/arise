import { createApiClient, createConnectionFetch, type ApiClient } from "@arise/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../packages/mcp/src/server.js";
import type { ServerOptions } from "../../packages/mcp/src/tools.js";
import { workflowData } from "./agent-workflow.js";

export function nativeApi(app: { request: (request: Request) => Response | Promise<Response> }) {
  const origin = "http://127.0.0.1:7777";
  return createApiClient(
    origin,
    createConnectionFetch(
      { baseUrl: origin, origin },
      async () => "test-api-token",
      (input, init) => Promise.resolve(app.request(input instanceof Request ? new Request(input, init) : new Request(String(input), init))),
    ),
  );
}

export async function nativeMcp(api: ApiClient, options: ServerOptions = {}) {
  const expected: { operation: string; input: Record<string, unknown> }[] = [];
  const approved: string[] = [];
  const server = createServer(api, {
    ...options,
    target: "http://127.0.0.1:7777",
    approve: async (request) => {
      const item = expected.shift();
      if (item === undefined || item.operation !== request.operation || request.target !== "http://127.0.0.1:7777") return false;
      const input = request.input;
      if (JSON.stringify(Object.entries(item.input).sort()) !== JSON.stringify(Object.entries(input).sort())) return false;
      approved.push(item.operation);
      return true;
    },
  });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "native-semantics", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    approved,
    data: (name: string, args: Record<string, unknown> = {}) => workflowData(client, name, args),
    allow(operation: string, input: Record<string, unknown>) {
      expected.push({ operation, input });
    },
    async write(name: string, operation: string, input: Record<string, unknown>) {
      expected.push({ operation, input });
      return workflowData(client, name, input);
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
