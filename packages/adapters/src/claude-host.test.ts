import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { createEventStream } from "@arise/sdk/ports";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeHost } from "./claude-host.js";
import type { Host } from "./opencode-client.js";

type Event = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

function fakeHost(name: string, calls: string[], active = "", failure?: { path: string; status: number }): Host {
  const events = createEventStream<Event>();
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${name}:${init?.method ?? "GET"}:${path}`);
      if (path === failure?.path) return new Response("fake-sensitive-value", { status: failure.status });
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
  if (path === "/api/integration/claude-agent")
    return Response.json({ data: { id: "claude-agent", methods: [{ id: "claude-login", type: "external" }] } });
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
  const root = await mkdtemp(join(tmpdir(), "arise-native-host-"));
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

for (const stage of ["startup", "credential", "external", "model", "shared", "lookup"]) {
  test(`model listings retain working providers after ${stage} failure and recover without cached diagnostics`, async () => {
    const root = await mkdtemp(join(tmpdir(), "arise-native-partial-"));
    const calls: string[] = [];
    let failing = true;
    let starts = 0;
    const failure = { path: "/api/credential", status: 503 };
    const base = fakeHost("base", calls, "a", stage === "lookup" || stage === "shared" ? failure : undefined);
    if (stage === "shared") failure.path = "/api/model";
    const host = claudeHost(base, {
      root,
      env: {},
      warn: (message) => calls.push(message),
      create: async () => {
        starts += 1;
        if (stage === "startup" && failing) throw new Error("fake-sensitive-value");
        const path = stage === "credential" ? "/api/credential" : "/api/integration/claude-agent/connect/external";
        const worker = fakeHost(
          "worker",
          calls,
          "",
          failing && ["credential", "external"].includes(stage) ? { path, status: 404 } : undefined,
        );
        if (stage === "model") {
          const original = worker.model.list;
          worker.model.list = (...args) => (failing ? Promise.reject(new Error("fake-sensitive-value")) : original(...args));
        }
        return worker;
      },
    });
    try {
      host.nativeAccounts?.bind("a", join(root, "native-accounts", crypto.randomUUID(), "claude"));
      const result = await host.listModels?.();
      expect(result?.errors).toHaveLength(1);
      expect(result?.data.map((model) => model.providerID)).toEqual(stage === "shared" ? ["claude-agent"] : ["other"]);
      expect(JSON.stringify(result?.errors)).not.toContain("fake-sensitive-value");
      expect(calls.join(" ")).not.toContain("fake-sensitive-value");
      if (stage === "external") expect(result?.errors[0]?.message).toContain("HTTP 404");
      failing = false;
      failure.path = "/never";
      expect((await host.listModels?.())?.errors).toEqual([]);
      expect((await host.model.list()).data).toHaveLength(2);
      expect(starts).toBeGreaterThan(0);
      if (["credential", "external"].includes(stage)) expect(calls).toContain("worker:close");
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("worker shutdown failure preserves the original setup failure as cause without logging secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-cause-"));
  const calls: string[] = [];
  const primary = new Error("private authentication output");
  const host = claudeHost(fakeHost("base", calls), {
    root,
    env: {},
    warn: (message) => calls.push(message),
    create: async () => ({
      ...fakeHost("worker", calls),
      credential: {
        ...fakeHost("credential", calls).credential,
        list: async () => {
          throw primary;
        },
      },
      close: async () => {
        throw new Error("private shutdown output");
      },
    }),
  });
  try {
    host.nativeAccounts?.bind("a", join(root, "native-accounts", crypto.randomUUID(), "claude"));
    const error = await host.withProvider?.("claude-agent", "a", async () => undefined).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    const setup = error instanceof Error ? error.cause : undefined;
    expect(setup instanceof Error ? setup.cause : undefined).toBe(primary);
    expect(calls.join(" ")).not.toContain("private");
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("worker setup errors are redacted and cleanup still closes the base runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-host-"));
  try {
    const calls: string[] = [];
    const host = claudeHost(fakeHost("base", calls), {
      root,
      env: {},
      warn: (message) => calls.push(message),
      create: async () => {
        throw new Error("fake-sensitive-value");
      },
    });
    const accounts = host.nativeAccounts;
    if (accounts === undefined) throw new Error("Native routing missing");
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    await expect(host.withProvider?.("claude-agent", "a", async () => undefined)).rejects.toThrow("could not be prepared");
    expect(calls.join(" ")).not.toContain("fake-sensitive-value");
    expect((await host.model.list()).data).toHaveLength(2);
    await host.close();
    expect(calls).toContain("base:close");
  } finally {
    await rm(root, { recursive: true });
  }
});
