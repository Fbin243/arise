import { expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { loginCommand, modelCommand } from "./account-commands.js";

test("legacy OAuth requiring a code stops for private continuation instead of echoing a code prompt", async () => {
  const paths: string[] = [];
  const lines: unknown[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path === "/api/providers") {
        return Response.json([{ id: "fixture", name: "Fixture", connected: false, methods: [{ id: "oauth", kind: "oauth" }] }]);
      }
      return Response.json({
        attemptId: "fixture-attempt",
        url: "https://example.invalid",
        instructions: "Private setup",
        needsCode: true,
      });
    },
  });
  const original = console.log;
  console.log = (line: unknown) => lines.push(line);
  try {
    await runCommand(loginCommand(client), { rawArgs: ["fixture"] });
    expect(paths).toEqual(["/api/providers", "/api/providers/fixture/oauth"]);
    expect(lines.join("\n")).toContain("Private code input required");
    expect(lines.join("\n")).not.toContain("Code:");
    expect(lines).not.toContain("connected");
  } finally {
    console.log = original;
  }
});

test("model output stays usable while provider-local errors are written only to stderr", async () => {
  const lines: unknown[] = [];
  const warnings: unknown[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async () =>
      Response.json({
        available: [{ ref: "healthy/chat", name: "Healthy" }],
        errors: [{ provider: "claude-agent", message: "Runtime incompatible" }],
      }),
  });
  const log = console.log;
  const error = console.error;
  console.log = (line: unknown) => {
    lines.push(line);
  };
  console.error = (line: unknown) => {
    warnings.push(line);
  };
  try {
    await runCommand(modelCommand(client), { rawArgs: [] });
    expect(lines).toEqual(["healthy/chat  Healthy"]);
    expect(warnings).toEqual(["claude-agent: Runtime incompatible"]);
  } finally {
    console.log = log;
    console.error = error;
  }
});

test("legacy Claude login uses command connect and surfaces the runtime gate rather than an OAuth error", async () => {
  const paths: string[] = [];
  const message = "OpenCode 2.3.2 incompatible: POST /api/integration/claude-agent/connect/external";
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (input, init) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path === "/api/providers") return Response.json([{ id: "claude-agent", methods: [{ id: "claude-login", kind: "command" }] }]);
      expect(JSON.parse(String(init?.body))).toEqual({ kind: "command", methodId: "claude-login" });
      return Response.json({ error: message }, { status: 400 });
    },
  });
  await expect(runCommand(loginCommand(client), { rawArgs: ["claude-agent"] })).rejects.toThrow(message);
  expect(paths).toEqual(["/api/providers", "/api/providers/claude-agent/connect"]);
});
