import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { checkClaudeConnection, claudeConnectEndpoint } from "./claude-capability.js";
import type { Host } from "./opencode-client.js";

function fixture(route: boolean, method: string, status = 200) {
  const calls: string[] = [];
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path === "/openapi.json") return Response.json({ paths: route ? { [claudeConnectEndpoint]: { post: {} } } : {} });
      return Response.json({ data: { methods: [{ id: "claude-login", type: method }] } }, { status });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.invalid", fetch: request });
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    endpoint: { url: "http://runtime.invalid", headers: {}, request },
  };
  return { host, calls };
}

test("capability checks actual route and external integration contract using only GET", async () => {
  const supported = fixture(true, "external");
  await checkClaudeConnection(supported.host);
  expect(supported.calls).toEqual(["GET /openapi.json", "GET /api/integration/claude-agent"]);
  for (const unsupported of [fixture(false, "external"), fixture(true, "command"), fixture(true, "external", 404)]) {
    await expect(checkClaudeConnection(unsupported.host)).rejects.toThrow("OpenCode 2.3.2");
    expect(unsupported.calls.every((call) => call.startsWith("GET "))).toBe(true);
  }
  const unavailable = fixture(true, "external");
  delete unavailable.host.endpoint;
  await expect(checkClaudeConnection(unavailable.host)).rejects.toThrow("/api/integration/claude-agent/connect/external");
});
