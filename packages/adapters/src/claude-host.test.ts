import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { createEventStream } from "@arise/sdk/ports";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeHost } from "./claude-host.js";
import type { Host } from "./opencode-client.js";
import { createOpenCodeAccounts } from "./accounts-opencode.js";

type Event = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

function fakeHost(name: string, calls: string[], active = ""): Host {
  const events = createEventStream<Event>();
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${name}:${init?.method ?? "GET"}:${path}`);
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
        { providerID: "claude-agent", modelID: name, name, enabled: true },
        { providerID: "other", modelID: name, name, enabled: true },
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
    const failure = await host.withProvider?.("claude-agent", "a", async () => undefined).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error("Missing setup failure");
    expect(failure.message).toContain("could not be prepared");
    expect(failure.cause).toEqual(new Error("fake-sensitive-value"));
    expect(calls.join(" ")).not.toContain("fake-sensitive-value");
    expect((await host.model.list()).data).toHaveLength(2);
    await host.close();
    expect(calls).toContain("base:close");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("404 worker setup is provider-local, closes failed workers, preserves the client cause and retries cleanly", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-404-"));
  const calls: string[] = [];
  let fail = true;
  const host = claudeHost(fakeHost("base", calls, "a"), {
    root,
    env: {},
    warn: (message) => calls.push(message),
    create: async () => {
      const worker = fakeHost("worker", calls);
      const request = Object.assign(async () => Response.json({ message: "never-log-this" }, { status: 404 }), {
        preconnect: fetch.preconnect,
      });
      return fail
        ? {
            ...worker,
            endpoint: { url: "http://worker.invalid", headers: {}, request },
            close: async () => {
              await worker.close();
              throw new Error("cleanup-secret");
            },
          }
        : worker;
    },
  });
  try {
    const accounts = host.nativeAccounts;
    if (!accounts) throw new Error("Native accounts missing");
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const view = await createOpenCodeAccounts(host).modelListing?.();
    expect(view?.available.map((model) => model.ref)).toEqual(["other/base"]);
    expect(view?.errors.map((failure) => failure.provider)).toEqual(["claude-agent"]);
    expect(calls).toContain("worker:close");
    expect(calls.join(" ")).toContain("POST /api/integration/claude-agent/connect/external HTTP 404");
    expect(calls.join(" ")).not.toMatch(/never-log-this|cleanup-secret/);
    const error = await host.withProvider?.("claude-agent", "a", async () => undefined).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error) || !(error.cause instanceof Error)) throw new Error("Missing client cause");
    expect(error.cause.message).toBe("never-log-this");
    expect(error.cause).toHaveProperty("status", 404);
    fail = false;
    const recovered = await createOpenCodeAccounts(host).modelListing?.();
    expect(recovered?.errors).toEqual([]);
    expect(recovered?.available.map((model) => model.ref)).toEqual(["other/base", "claude-agent/worker"]);
    expect(await createOpenCodeAccounts(host).models()).toEqual(recovered?.available ?? []);
  } finally {
    await host.close();
    await rm(root, { recursive: true });
  }
});

test("native models survive a failed shared model request without advertising shared results", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-shared-"));
  const calls: string[] = [];
  const base = fakeHost("base", calls, "a");
  base.model.list = async () => {
    throw new Error("shared-secret");
  };
  const host = claudeHost(base, { root, env: {}, warn: (m) => calls.push(m), create: async () => fakeHost("worker", calls) });
  try {
    const accounts = host.nativeAccounts;
    if (!accounts) throw new Error("Native accounts missing");
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const view = await createOpenCodeAccounts(host).modelListing?.();
    expect(view?.available.map((model) => model.ref)).toEqual(["claude-agent/worker"]);
    expect(view?.errors).toEqual([{ provider: "shared", message: "Shared provider models could not be listed." }]);
  } finally {
    await host.close();
    await rm(root, { recursive: true });
  }
});
