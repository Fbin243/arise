import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { connectClaudeExternal } from "./claude-connect.js";
import type { Host } from "./opencode-client.js";

test("external registration preserves authenticated transport and HTTP status on declared client errors", async () => {
  const calls: { path: string; auth: string | null; body: unknown }[] = [];
  let status = 204;
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({
        path: new URL(String(input)).pathname,
        auth: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      return status === 204
        ? new Response(null, { status })
        : Response.json({ name: "IntegrationNotFoundError", message: "private body" }, { status });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.invalid", fetch: request });
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    endpoint: { url: "http://runtime.invalid", headers: { authorization: "Bearer fixture" }, request },
  };
  await connectClaudeExternal(host, "Native account");
  expect(calls[0]).toEqual({
    path: "/api/integration/claude-agent/connect/external",
    auth: "Bearer fixture",
    body: { methodID: "claude-login", label: "Native account" },
  });
  status = 404;
  const failure: unknown = await connectClaudeExternal(host, "Native account").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).toHaveProperty("status", 404);
  expect(failure).toHaveProperty("message", "private body");
});
