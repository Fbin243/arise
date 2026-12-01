import { expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { loginCommand } from "./account-commands.js";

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
