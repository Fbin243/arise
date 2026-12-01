import { createApiClient, createConnectionFetch } from "@arise/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server.js";
import type { ServerOptions } from "./tools.js";

export interface HttpCall {
  method: string;
  url: URL;
  body: unknown;
  authorization: string | null;
  redirect: RequestInit["redirect"];
  signal: RequestInit["signal"];
  accept: string | null;
}

interface Fixture {
  options?: ServerOptions;
  reply?: (call: HttpCall) => Response | Promise<Response>;
}

function reply(call: HttpCall): Response {
  if (call.url.pathname.includes("/connection/") && call.method === "GET") return Response.json({ status: "pending" });
  if (call.url.pathname === "/api/quests") return Response.json([{ id: "12345678-full/quest", facts: { answer: 42 } }]);
  if (call.url.pathname.startsWith("/api/quest-identities/")) return Response.json({ id: "12345678-full/quest" });
  if (call.url.pathname.startsWith("/api/quests/") && call.method === "GET") {
    return Response.json({ id: "12345678-full/quest", facts: { answer: 42 } });
  }
  return Response.json({ id: "accepted-full-quest-id", ok: true });
}

export async function setup(fixture: Fixture = {}) {
  const calls: HttpCall[] = [];
  const connection = { baseUrl: "http://127.0.0.1:7777", origin: "http://127.0.0.1:7777" };
  const fetcher = createConnectionFetch(
    connection,
    () => Promise.resolve("fixture-token"),
    (input, init) => {
      const call = {
        method: init?.method ?? "GET",
        url: new URL(input instanceof Request ? input.url : String(input)),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        authorization: new Headers(init?.headers).get("authorization"),
        redirect: init?.redirect,
        signal: init?.signal,
        accept: new Headers(init?.headers).get("accept"),
      };
      calls.push(call);
      return Promise.resolve((fixture.reply ?? reply)(call));
    },
  );
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer(createApiClient(connection.baseUrl, fetcher), { target: connection.origin, ...fixture.options });
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientTransport);
  return { client, server, calls };
}
