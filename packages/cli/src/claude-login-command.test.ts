import { expect, test } from "bun:test";
import { loginClaude } from "./claude-login-command.js";
import { AriseApi } from "./api.js";

test("Claude login waits for status-driven validation and profile persistence before reporting connected", async () => {
  const events: string[] = [];
  let authenticated = false;
  let saved = false;
  let polls = 0;
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (_url, init) => {
      if (init?.method === "POST") {
        authenticated = true;
        return Response.json({ attempt: { kind: "command", attemptId: "attempt", instructions: "private auth output" } });
      }
      expect(authenticated).toBe(true);
      expect(saved).toBe(false);
      polls++;
      if (polls === 1) return Response.json({ status: "pending" });
      events.push("validate", "persist");
      saved = true;
      return Response.json({ status: "complete" });
    },
  });
  const log = console.log;
  console.log = (line: unknown) => {
    if (line === "connected") expect(saved).toBe(true);
    events.push(String(line));
  };
  try {
    await loginClaude(client, "claude-agent", { id: "claude-login", kind: "command" });
    expect(events.slice(-3)).toEqual(["validate", "persist", "connected"]);
    expect(polls).toBe(2);
    expect(events.join(" ")).not.toContain("private auth output");
  } finally {
    console.log = log;
  }
});

test("failed connection-status requests cancel the unfinished Claude attempt", async () => {
  const methods: string[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (_url, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method === "POST") return Response.json({ attempt: { kind: "command", attemptId: "attempt" } });
      if (init?.method === "DELETE") return Response.json({ ok: true });
      throw new Error("Connection lost");
    },
  });
  const log = console.log;
  console.log = () => undefined;
  try {
    await expect(loginClaude(client, "claude-agent", { id: "claude-login", kind: "command" })).rejects.toThrow("Connection lost");
    expect(methods).toEqual(["POST", "GET", "DELETE"]);
  } finally {
    console.log = log;
  }
});

test("Claude worker validation failure rejects login with safe diagnostics instead of reporting connected", async () => {
  const lines: unknown[] = [];
  const message = "/api/integration/claude-agent/connect/external failed (HTTP 404)";
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (_url, init) =>
      init?.method === "POST"
        ? Response.json({ attempt: { kind: "command", attemptId: "attempt" } })
        : Response.json({ status: "failed", message }),
  });
  const log = console.log;
  console.log = (line: unknown) => lines.push(line);
  try {
    await expect(loginClaude(client, "claude-agent", { id: "claude-login", kind: "command" })).rejects.toThrow(message);
    expect(lines).not.toContain("connected");
  } finally {
    console.log = log;
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`unfinished Claude login is cancelled on ${signal} and signal handlers are removed`, async () => {
    const before = [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];
    const methods: string[] = [];
    const client = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async (_url, init) => {
        methods.push(init?.method ?? "GET");
        if (init?.method === "POST") return Response.json({ attempt: { kind: "command", attemptId: "attempt" } });
        if (init?.method === "DELETE") return Response.json({ ok: true });
        process.emit(signal);
        return Response.json({ status: "pending" });
      },
    });
    const log = console.log;
    console.log = () => undefined;
    try {
      await expect(loginClaude(client, "claude-agent", { id: "claude-login", kind: "command" })).rejects.toThrow("interrupted");
      expect(methods).toEqual(["POST", "GET", "DELETE"]);
      expect([process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")]).toEqual(before);
    } finally {
      console.log = log;
    }
  });
}
