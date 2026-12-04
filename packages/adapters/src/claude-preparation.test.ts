import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { connectClaude, prepareClaude, validateClaude } from "./claude-preparation.js";
import type { Host } from "./opencode-client.js";

function fixture(status = 204, existing = false) {
  const calls: string[] = [];
  const request: typeof fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0]) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path === "/api/credential") return Response.json({ data: existing ? [{ id: "a", integrationID: "claude-agent" }] : [] });
      if (path === "/api/integration/claude-agent")
        return Response.json({ data: { id: "claude-agent", methods: [{ id: "claude-login", type: "external" }] } });
      return new Response(null, { status });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.test", fetch: request });
  const host: Host = {
    ...client,
    sessions: client.session,
    endpoint: { url: "http://runtime.test", headers: {}, request },
    close: async () => {
      calls.push("close");
    },
  };
  return { host, calls };
}

test("preparation reuses an existing credential and validation closes a successful worker", async () => {
  const { host, calls } = fixture(204, true);
  expect(await prepareClaude(host, () => undefined)).toBe(host);
  expect(calls).toEqual(["/api/credential"]);
  await validateClaude(
    async () => host,
    () => undefined,
  );
  expect(calls).toEqual(["/api/credential", "/api/credential", "close"]);
});

test("external connection supports SDK-only hosts and validates new isolated workers", async () => {
  const { host, calls } = fixture();
  delete host.endpoint;
  await connectClaude(host, "Account");
  await validateClaude(
    async () => host,
    () => undefined,
  );
  expect(calls).toEqual([
    "/api/integration/claude-agent",
    "/api/integration/claude-agent/connect/external",
    "/api/credential",
    "/api/integration/claude-agent",
    "/api/integration/claude-agent/connect/external",
    "close",
  ]);
});

test("validation closes failed workers and exposes safe HTTP status with the original cause", async () => {
  const { host, calls } = fixture(404);
  const warnings: string[] = [];
  const error = await validateClaude(
    async () => host,
    (message) => warnings.push(message),
  ).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toContain("HTTP 404");
  expect(calls.at(-1)).toBe("close");
  expect(warnings).toHaveLength(1);
  if (!(error instanceof Error)) throw new Error("Missing error");
  expect(error.cause).toBeInstanceOf(Error);
});
