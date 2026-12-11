import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeWorkers } from "./claude-workers.js";
import { claudeRouting } from "./claude-routing.js";
import type { Host } from "./opencode-client.js";
import { ProviderProfiles } from "./provider-profiles.js";
import { memoryProfileSettings } from "./profile-settings.js";

function endpoint(name: string, calls: string[]): Host {
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${name}:${init?.method ?? "GET"}:${url.pathname}`);
      if (url.pathname === "/api/session" && init?.method === "POST") return Response.json({ data: { id: `session-${name}` } });
      if (url.pathname.endsWith("/prompt") || url.pathname.endsWith("/interrupt")) return Response.json({ data: {} });
      if (url.pathname.endsWith("/message")) return Response.json({ data: [], cursor: {} });
      if (url.pathname.endsWith("/context")) return Response.json({ data: [] });
      if (init?.method === "POST" || init?.method === "PATCH" || init?.method === "DELETE") return new Response(null, { status: 204 });
      return Response.json({ data: { id: `session-${name}` } });
    },
    { preconnect: fetch.preconnect },
  );
  const url = `http://${name}.invalid`;
  const client = OpenCode.make({ baseUrl: url, fetch: request });
  return {
    ...client,
    sessions: client.session,
    endpoint: { url, headers: { authorization: `fake-${name}` }, request },
    close: async () => undefined,
  };
}

test("all native session operations route to their persisted account even outside the initiating request", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-routing-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const calls: string[] = [];
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const base = endpoint("base", calls);
    const pool = new ClaudeWorkers(
      accounts,
      async (directory) => {
        const id = directory === accounts.directory("a") ? "a" : "b";
        return endpoint(id, calls);
      },
      () => undefined,
    );
    const routed = claudeRouting(base, pool);
    await Promise.all(
      ["a", "b"].map((id) =>
        pool.withAccount(id, async () => {
          expect((await routed.sessions.create({ model: { providerID: "claude-agent", id: "same-model" } })).id).toBe(`session-${id}`);
        }),
      ),
    );
    expect(accounts.credential("session-a")).toBe("a");
    await pool.withAccount("b", () => routed.sessions.prompt({ sessionID: "session-a", text: "continue" }));
    await routed.sessions.interrupt({ sessionID: "session-b" });
    await routed.sessions.context({ sessionID: "session-a" });
    await routed.message.list({ sessionID: "session-b", limit: 10 });
    await routed.permission.reply({ sessionID: "session-a", requestID: "ask", decision: "reject" });
    const { url, request } = routed.endpoint;
    await request(`${url}/api/session/session-b/form`);
    await request(`${url}/api/session/session-b/form/choice/reply`, { method: "POST" });
    await routed.sessions.switchModel({ sessionID: "session-a", model: { providerID: "claude-agent", id: "same-model" } });
    await routed.sessions.get({ sessionID: "legacy" });
    expect(calls).toContain("a:POST:/api/session/session-a/prompt");
    expect(calls).toContain("b:POST:/api/session/session-b/interrupt");
    expect(calls).toContain("a:GET:/api/session/session-a/context");
    expect(calls).toContain("b:GET:/api/session/session-b/message");
    expect(calls).toContain("a:POST:/api/session/session-a/permission/ask/reply");
    expect(calls).toContain("b:GET:/api/session/session-b/form");
    expect(calls).toContain("b:POST:/api/session/session-b/form/choice/reply");
    expect(calls).toContain("base:GET:/api/session/legacy");
    await pool.close();
    const restored = new ClaudeWorkers(
      new ClaudeAccounts(root),
      async () => endpoint("restored", calls),
      () => undefined,
    );
    await claudeRouting(base, restored).sessions.get({ sessionID: "session-a" });
    expect(calls).toContain("restored:GET:/api/session/session-a");
    await claudeRouting(base, restored).sessions.remove({ sessionID: "session-a" });
    expect(new ClaudeAccounts(root).credential("session-a")).toBeUndefined();
    await restored.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("an in-flight native wait never blocks abort routing to that same pinned account", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-abort-"));
  const waiting = Promise.withResolvers<Response>();
  try {
    const accounts = new ClaudeAccounts(root);
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    accounts.pin("session-a", "a");
    const calls: string[] = [];
    const native = endpoint("a", calls);
    const transport = native.endpoint;
    if (transport === undefined) throw new Error("Fake transport missing");
    const original = transport.request;
    const began = Promise.withResolvers<void>();
    transport.request = Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(input).endsWith("/wait")) {
          began.resolve();
          return waiting.promise;
        }
        return original(input, init);
      },
      { preconnect: fetch.preconnect },
    );
    const pool = new ClaudeWorkers(
      accounts,
      () => Promise.resolve(native),
      () => undefined,
    );
    const routed = claudeRouting(endpoint("base", calls), pool);
    const pending = routed.sessions.wait({ sessionID: "session-a" });
    await began.promise;
    await routed.sessions.interrupt({ sessionID: "session-a" });
    expect(calls).toContain("a:POST:/api/session/session-a/interrupt");
    waiting.resolve(new Response(null, { status: 204 }));
    await pending;
    await pool.close();
  } finally {
    waiting.resolve(new Response(null, { status: 204 }));
    await rm(root, { recursive: true });
  }
});

test("manual Claude activation selects B for new sessions while existing A sessions keep their pinned identity", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-manual-"));
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const calls: string[] = [];
    const base = endpoint("base", calls);
    const credentials = ["a", "b"].map((id) => ({
      id,
      integrationID: "claude-agent",
      label: id,
      active: id === "a",
      value: { type: "external" as const, methodID: "claude-login" },
    }));
    const activated: string[] = [];
    base.credential.list = () => Promise.resolve(credentials);
    base.integration.list = () => Promise.resolve({ location: { directory: "/fake" }, data: [] });
    base.credential.activate = ({ credentialID }) => {
      activated.push(credentialID);
      for (const credential of credentials) credential.active = credential.id === credentialID;
      return Promise.resolve();
    };
    const manager = new ProviderProfiles(
      { ...base, nativeAccounts: accounts },
      (credential) =>
        Promise.resolve({
          status: credential.id === "a" ? "exhausted" : "available",
          windows: [],
          checkedAt: Date.now(),
        }),
      memoryProfileSettings({ autoSwitch: true }),
    );
    const pool = new ClaudeWorkers(
      accounts,
      (directory) => Promise.resolve(endpoint(directory === accounts.directory("a") ? "a" : "b", calls)),
      () => undefined,
    );
    const routed = claudeRouting(base, pool);
    const original = await manager.prepare("claude-agent");
    expect(original).toBe("a");
    expect(activated).toEqual([]);
    expect((await pool.withAccount(original, () => routed.sessions.create())).id).toBe("session-a");
    await manager.activate("claude-agent", "b");
    const selected = await manager.prepare("claude-agent");
    expect(selected).toBe("b");
    expect((await pool.withAccount(selected, () => routed.sessions.create())).id).toBe("session-b");
    await pool.withAccount(selected, () => routed.sessions.prompt({ sessionID: "session-a", text: "Existing conversation" }));
    expect(accounts.credential("session-a")).toBe("a");
    expect(accounts.credential("session-b")).toBe("b");
    expect(calls).toContain("a:POST:/api/session/session-a/prompt");
    expect(calls).not.toContain("b:POST:/api/session/session-a/prompt");
    expect(await manager.report("claude-agent", { message: "usage_limit_reached", status: 429 }, "a")).toBeUndefined();
    expect(await manager.prepare("claude-agent")).toBe("b");
    expect(activated).toEqual(["b"]);
    await pool.close();
  } finally {
    await rm(root, { recursive: true });
  }
});
