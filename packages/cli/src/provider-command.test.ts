import { afterEach, expect, spyOn, test } from "bun:test";
import { defineCommand, runCommand } from "citty";
import { AriseApi } from "./api.js";
import * as input from "./input.js";
import { registerLocalApproval, runOutput } from "./output.js";
import { accountSurfaceCommands, modelPriceCommand } from "./provider-command.js";

afterEach(() => {
  registerLocalApproval();
  process.exitCode = 0;
});

function fixture() {
  const calls: { path: string; method: string; body: unknown }[] = [];
  const client = new AriseApi({
    fetchImpl: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, method: init?.method ?? "GET", body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      if (path.endsWith("/connect"))
        return Response.json({ attempt: { kind: "command", attemptId: "attempt-full", url: "private-url", instructions: "private-hint" } });
      if (path.endsWith("/oauth"))
        return Response.json({ attemptId: "attempt-full", url: "private-url", instructions: "private-hint", needsCode: true });
      if (path.includes("/connection/") || path.endsWith("/oauth/a"))
        return Response.json({ status: "pending", url: "private-url", message: "private-hint" });
      if (path === "/api/providers")
        return Response.json([
          { id: "p", name: "Provider", connected: false, methods: [{ id: "m", kind: "key", form: [{ url: "private-url" }] }] },
        ]);
      if (path === "/api/provider-profiles") return Response.json([]);
      return Response.json({ ok: true, autoSwitch: false });
    },
  });
  const command = defineCommand({ subCommands: { ...accountSurfaceCommands(client), prices: modelPriceCommand(client) } });
  return { calls, run: (args: string[]) => runCommand(command, { rawArgs: args }) };
}

test("read commands withhold login links, instructions and forms", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const f = fixture();
    await f.run(["provider", "list"]);
    await f.run(["provider", "connection", "p", "a", "--kind", "oauth"]);
    await f.run(["provider", "oauth", "status", "p", "a"]);
    await f.run(["profile", "list"]);
    await f.run(["profile", "settings", "get"]);
    await f.run(["prices"]);
    expect(f.calls.map((call) => call.path)).toEqual([
      "/api/providers",
      "/api/providers/p/connection/oauth/a",
      "/api/providers/p/oauth/a",
      "/api/provider-profiles",
      "/api/provider-profiles/settings",
      "/api/model-prices",
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-");
    expect(log.mock.calls[1]).toEqual(['{"status":"pending","actionNeeded":true,"channel":"dashboard"}']);
  } finally {
    log.mockRestore();
  }
});

test("private connection input is consumed only after trusted approval and sent unchanged", async () => {
  const stdin = spyOn(input, "privateStdin").mockResolvedValue(
    '{"key":"private-key","answer":{"text":"private-answer","n":2,"ok":true,"many":["x"]}}',
  );
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const f = fixture();
    const args = ["provider", "connect", "p", "--kind", "key", "--method", "m", "--stdin", "--label", "label", "--replace-profile", "old"];
    await expect(f.run(args)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(stdin).not.toHaveBeenCalled();
    expect(f.calls).toHaveLength(0);
    registerLocalApproval(async (request) => {
      expect(request.operation).toBe("provider_connect");
      expect(request.target).toEqual({ provider: "p", kind: "key", methodId: "m", label: "label", replaceProfile: "old" });
      expect(JSON.stringify(request)).not.toContain("private-");
      return true;
    });
    await f.run(args);
    expect(f.calls[0]?.body).toEqual({
      kind: "key",
      methodId: "m",
      key: "private-key",
      answer: { text: "private-answer", n: 2, ok: true, many: ["x"] },
      label: "label",
      replaceProfile: "old",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-");
    expect(log.mock.calls[0]).toEqual(['{"attemptId":"attempt-full","kind":"command","actionNeeded":true,"channel":"dashboard"}']);
    stdin.mockResolvedValue('{"answer":{"bad":{"secret":"private-value"}}}');
    await expect(f.run(args)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toHaveLength(1);
  } finally {
    stdin.mockRestore();
    log.mockRestore();
  }
});

test("mutations fail closed in JSON and reject literal secrets without HTTP", async () => {
  const stdin = spyOn(input, "privateStdin").mockResolvedValue("private-code");
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  try {
    const f = fixture();
    await runOutput(true, () => f.run(["provider", "oauth", "complete", "p", "a", "--code-stdin"]));
    expect(process.exitCode).toBe(1);
    expect(approvals).toBe(0);
    expect(stdin).not.toHaveBeenCalled();
    await expect(f.run(["provider", "connect", "p", "--kind", "key", "--method", "m", "--key", "private-key"])).rejects.toMatchObject({
      code: "PRIVATE_INPUT_REQUIRED",
    });
    await expect(f.run(["provider", "oauth", "complete", "p", "a", "--code", "private-code"])).rejects.toMatchObject({
      code: "PRIVATE_INPUT_REQUIRED",
    });
    expect(f.calls).toHaveLength(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-");
  } finally {
    stdin.mockRestore();
    log.mockRestore();
  }
});

test("OAuth and profile mutation routes retain exact parameters and bodies", async () => {
  const stdin = spyOn(input, "privateStdin").mockResolvedValue("private-code");
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  registerLocalApproval(async () => true);
  try {
    const f = fixture();
    await f.run(["provider", "oauth", "start", "p", "--method", "m"]);
    await f.run(["provider", "oauth", "complete", "p", "a", "--code-stdin"]);
    await f.run(["provider", "cancel", "p", "a", "--kind", "command"]);
    await f.run(["profile", "activate", "p", "full-profile"]);
    await f.run(["profile", "rename", "p", "full-profile", "--label", "New"]);
    await f.run(["profile", "delete", "p", "full-profile"]);
    await f.run(["profile", "settings", "set", "--auto-switch", "false"]);
    expect(f.calls).toEqual([
      { path: "/api/providers/p/oauth", method: "POST", body: { methodId: "m" } },
      { path: "/api/providers/p/oauth/a/complete", method: "POST", body: { code: "private-code" } },
      { path: "/api/providers/p/connection/command/a", method: "DELETE", body: undefined },
      { path: "/api/providers/p/profiles/full-profile/activate", method: "POST", body: undefined },
      { path: "/api/providers/p/profiles/full-profile", method: "PATCH", body: { label: "New" } },
      { path: "/api/providers/p/profiles/full-profile", method: "DELETE", body: undefined },
      { path: "/api/provider-profiles/settings", method: "PUT", body: { autoSwitch: false } },
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-");
    await expect(f.run(["profile", "settings", "set", "--auto-switch", "maybe"])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  } finally {
    stdin.mockRestore();
    log.mockRestore();
  }
});

test("account failures never reflect upstream private payloads", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const client = new AriseApi({
    fetchImpl: async () => Response.json({ error: "private-key", problems: ["private-code"] }, { status: 400 }),
  });
  const command = defineCommand({ subCommands: accountSurfaceCommands(client) });
  try {
    await runOutput(true, () => runCommand(command, { rawArgs: ["provider", "connection", "p", "a", "--kind", "oauth"] }));
    expect(process.exitCode).toBe(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-");
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).error.httpStatus).toBe(400);
  } finally {
    log.mockRestore();
  }
});
