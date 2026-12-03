import { expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { loginCommand, modelCommand } from "./account-commands.js";

test("models print usable entries to stdout and request-scoped provider warnings to stderr", async () => {
  const lines: unknown[] = [];
  const warnings: unknown[] = [];
  let errors = [{ provider: "claude-agent", message: "Endpoint failed (HTTP 404)" }];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async () =>
      Response.json({
        available: [{ ref: "p/m", name: "Model" }],
        errors,
      }),
  });
  const original = { log: console.log, error: console.error };
  console.log = (line: unknown) => lines.push(line);
  console.error = (line: unknown) => warnings.push(line);
  try {
    await runCommand(modelCommand(client), { rawArgs: [] });
    expect(lines).toEqual(["p/m  Model"]);
    expect(warnings).toEqual(["Warning: claude-agent: Endpoint failed (HTTP 404)"]);
    errors = [];
    await runCommand(modelCommand(client), { rawArgs: [] });
    expect(warnings).toHaveLength(1);
  } finally {
    console.log = original.log;
    console.error = original.error;
  }
});

for (const kind of ["command", "external"]) {
  test(`Claude login routes ${kind} methods through the connection flow without exposing authentication output`, async () => {
    const paths: string[] = [];
    const lines: unknown[] = [];
    const client = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async (input, init) => {
        const path = new URL(String(input)).pathname;
        paths.push(path);
        if (path === "/api/providers")
          return Response.json([
            {
              id: "claude-agent",
              methods: [{ id: "claude-login", kind }],
            },
          ]);
        if (init?.method !== "POST") return Response.json({ status: "complete" });
        expect(JSON.parse(String(init?.body))).toEqual({ kind, methodId: "claude-login" });
        return Response.json({ attempt: kind === "external" ? null : { kind, attemptId: "id", instructions: "private auth output" } });
      },
    });
    const log = console.log;
    console.log = (line: unknown) => lines.push(line);
    try {
      await runCommand(loginCommand(client), { rawArgs: ["claude-agent"] });
      const expected = ["/api/providers", "/api/providers/claude-agent/connect"];
      if (kind === "command") expected.push("/api/providers/claude-agent/connection/command/id");
      expect(paths).toEqual(expected);
      expect(lines.join(" ")).not.toContain("private auth output");
      expect(lines.join(" ")).toContain(kind === "external" ? "connected" : "Sign-in started");
      expect(lines.at(-1)).toBe("connected");
    } finally {
      console.log = log;
    }
  });
}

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
