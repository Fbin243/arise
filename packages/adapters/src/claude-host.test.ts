import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { createEventStream } from "@arise/sdk/ports";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeHost } from "./claude-host.js";
import type { Host } from "./opencode-client.js";

type Event = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

function fakeHost(name: string, calls: string[], active = "", failCredential = false): Host {
  const events = createEventStream<Event>();
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${name}:${init?.method ?? "GET"}:${path}`);
      if (path === "/api/credential" && init?.method === "POST") {
        calls.push(`${name}:credential:${String(init.body)}`);
        if (failCredential) return Response.json({ message: "credential-secret raw body" }, { status: 404 });
      }
      return fakeResponse(name, path, init?.method ?? "GET", active);
    },
    { preconnect: fetch.preconnect },
  );
  const url = `http://${name}.invalid`;
  const client = OpenCode.make({ baseUrl: url, fetch: request });
  return {
    ...client,
    sessions: client.session,
    endpoint: { url, headers: {}, request },
    event: {
      subscribe: ((options?: { signal?: AbortSignal }) => {
        options?.signal?.addEventListener("abort", () => events.close(), { once: true });
        return events;
      }) as Host["event"]["subscribe"],
    },
    configure: () => true,
    apply: async () => {
      calls.push(`${name}:reload`);
    },
    close: async () => {
      events.close();
      calls.push(`${name}:close`);
    },
  };
}

function fakeResponse(name: string, path: string, method: string, active: string): Response {
  if (path === "/api/credential")
    return Response.json({
      data: active ? [{ id: active, active: true, integrationID: "claude-agent", value: { type: "external" } }] : [],
    });
  if (path === "/api/model")
    return Response.json({
      data: [
        { providerID: "claude-agent", modelID: name },
        { providerID: "other", modelID: name },
      ],
    });
  if (path === "/api/session") {
    if (method === "POST") return Response.json({ data: { id: `session-${name}` } });
    return Response.json({ data: [], cursor: {} });
  }
  if (path.endsWith("/prompt")) return Response.json({ data: {} });
  if (method === "POST") return new Response(null, { status: 204 });
  return Response.json({ data: { id: `session-${name}`, title: "agent:quest123", metadata: { questId: "quest123" } } });
}

test("owned workers receive isolated auth and runtime roots, preserve pins and expose native models and transcripts", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-host-"));
  try {
    const calls: string[] = [];
    const starts: { root: string; env: NodeJS.ProcessEnv }[] = [];
    const host = claudeHost(fakeHost("base", calls, "a"), {
      root,
      env: {
        PATH: "/not-a-real-executable-path",
        CLAUDE_CONFIG_DIR: "/legacy/shared",
        CLAUDE_SECURESTORAGE_CONFIG_DIR: "/shared",
        ANTHROPIC_API_KEY: "fake-key",
      },
      warn: (message) => calls.push(message),
      create: async (options) => {
        starts.push(options);
        return fakeHost(`worker${starts.length}`, calls);
      },
    });
    const accounts = host.nativeAccounts;
    if (accounts === undefined || host.withProvider === undefined) throw new Error("Native routing was not installed");
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    host.configure?.([]);
    await host.apply?.();
    expect((await host.model.list()).data.map((model) => model.modelID)).toEqual(["base", "worker1"]);
    await host.withProvider("claude-agent", "a", async () => {
      expect((await host.sessions.create()).id).toBe("session-worker1");
    });
    await host.withProvider("claude-agent", "b", async () => {
      expect((await host.sessions.create()).id).toBe("session-worker2");
    });
    await host.sessions.prompt({ sessionID: "session-worker1", text: "continue" });
    expect(calls).toContain("worker1:POST:/api/session/session-worker1/prompt");
    expect(starts).toHaveLength(2);
    expect(starts[0]?.root).not.toBe(starts[1]?.root);
    expect(starts[0]?.env["CLAUDE_CONFIG_DIR"]).toBe(accounts.directory("a"));
    expect(starts[1]?.env["CLAUDE_CONFIG_DIR"]).toBe(accounts.directory("b"));
    expect(starts[0]?.env["CLAUDE_SECURESTORAGE_CONFIG_DIR"]).toBeUndefined();
    expect(starts[0]?.env["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(host.claudeUsageSources?.("a").configDir).toBe(accounts.directory("a"));
    expect(host.claudeUsageSources?.("b").configDir).toBe(accounts.directory("b"));
    expect(host.claudeUsageSources?.("legacy").configDir).toBe("/legacy/shared");
    expect((await host.sessions.list({ search: "quest123" })).data).toHaveLength(2);
    expect((await host.sessions.list({ search: "absent" })).data).toHaveLength(0);
    expect(await host.nativeAuth?.("missing")).toBe(false);
    expect(await host.nativeAuth?.("a")).toBe(false);
    await host.close();
    expect(calls).toContain("worker1:close");
    expect(calls).toContain("worker2:close");
    expect(calls).toContain("base:close");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("worker setup errors are redacted and cleanup still closes the base runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-host-"));
  try {
    const calls: string[] = [];
    const cause = new Error("fake-sensitive-value");
    const host = claudeHost(fakeHost("base", calls), {
      root,
      env: {},
      warn: (message) => calls.push(message),
      create: async () => {
        throw cause;
      },
    });
    const accounts = host.nativeAccounts;
    if (accounts === undefined) throw new Error("Native routing missing");
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    await expect(host.withProvider?.("claude-agent", "a", async () => undefined)).rejects.toThrow("could not be prepared");
    await expect(host.withProvider?.("claude-agent", "a", async () => undefined)).rejects.toHaveProperty("cause", cause);
    expect(calls.join(" ")).not.toContain("fake-sensitive-value");
    expect((await host.model.list()).data).toHaveLength(2);
    await host.close();
    expect(calls).toContain("base:close");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("native preparation failure preserves other models and recovers without changing account bindings", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-partial-"));
  const calls: string[] = [];
  let fail = true;
  const host = claudeHost(fakeHost("base", calls, "a"), {
    root,
    env: {},
    warn: (message) => calls.push(message),
    create: async () => {
      return fakeHost(fail ? "failed" : "recovered", calls, "", fail);
    },
  });
  try {
    const accounts = host.nativeAccounts;
    if (!accounts) throw new Error("Missing native accounts");
    const directory = join(accounts.root, crypto.randomUUID(), "claude");
    accounts.bind("a", directory);
    expect((await host.model.list()).data.map((model) => model.providerID)).toEqual(["other"]);
    expect(host.providerDiagnostics?.()).toEqual([expect.objectContaining({ provider: "claude-agent", status: 404 })]);
    expect(calls.join(" ")).not.toContain("credential-secret");
    expect(accounts.directory("a")).toBe(directory);
    expect(calls).toContain("failed:close");
    fail = false;
    expect((await host.model.list()).data.map((model) => model.modelID)).toEqual(["base", "recovered"]);
    expect(host.providerDiagnostics?.()).toEqual([]);
    expect(calls).toContain("recovered:POST:/api/credential");
    const registration = calls.find((call) => call.startsWith("recovered:credential:"));
    expect(JSON.parse(registration?.slice("recovered:credential:".length) ?? "null")).toEqual({
      integrationID: "claude-agent",
      value: { type: "external", methodID: "claude-login" },
      label: "Native account",
    });
    expect(calls.some((call) => call.endsWith("/external"))).toBe(false);
  } finally {
    await host.close();
    await rm(root, { recursive: true });
  }
});
