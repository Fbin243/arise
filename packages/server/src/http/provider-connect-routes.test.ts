import { expect, test } from "bun:test";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { accountRoutes } from "./accounts-routes.js";

function setup(extended = true) {
  const calls: unknown[] = [];
  const accounts: ProviderAuthPort = {
    models: async () => [],
    providers: async () => [],
    connectKey: async (...args) => {
      calls.push(args);
    },
    startOauth: async (...args) => {
      calls.push(args);
      return { attemptId: "old", url: "https://provider.test", instructions: "", needsCode: true };
    },
    oauthStatus: async () => ({ status: "pending" }),
    completeOauth: async (...args) => {
      calls.push(args);
    },
  };
  if (extended) {
    accounts.connect = async (...args) => {
      calls.push(args);
      return { kind: "command", attemptId: "a" };
    };
    accounts.connectionStatus = async (...args) => {
      calls.push(args);
      return { status: "failed", message: "Denied" };
    };
    accounts.cancelConnection = async (...args) => {
      calls.push(args);
    };
  }
  return { app: accountRoutes(accounts), calls, accounts };
}

test("model listing returns HTTP 200 partial results with per-request diagnostics and legacy fallback", async () => {
  const { app, accounts } = setup();
  expect(await (await app.request("/models")).json()).toEqual({ available: [], errors: [] });
  const available = [{ ref: "working/model", provider: "working", name: "Model" }];
  let errors = [{ provider: "claude-agent", message: "External connection failed (HTTP 404)" }];
  accounts.listModels = async () => ({ available, errors });
  const partial = await app.request("/models");
  expect(partial.status).toBe(200);
  expect(await partial.json()).toEqual({ available, errors });
  errors = [];
  expect(await (await app.request("/models")).json()).toEqual({ available, errors: [] });
});

test("model listing carries variant IDs through both typed and legacy endpoints", async () => {
  const { app, accounts } = setup();
  const available = [{ ref: "claude-agent/sonnet", provider: "claude-agent", name: "Sonnet", variants: ["medium", "high"] }];
  accounts.models = async () => available;
  expect(await (await app.request("/models")).json()).toEqual({ available, errors: [] });
  accounts.listModels = async () => ({ available, errors: [] });
  expect(await (await app.request("/models")).json()).toEqual({ available, errors: [] });
});

test("new connection endpoint forwards method and all form answer types", async () => {
  const { app, calls } = setup();
  const body = {
    kind: "external",
    methodId: "profile",
    label: "Home",
    replaceProfile: "old",
    answer: { profile: "work", count: 2, enabled: false, scopes: ["read"] },
  };
  const res = await app.request("/providers/p/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ attempt: { kind: "command", attemptId: "a" } });
  expect(calls).toEqual([["p", body]]);
});

test("rejects empty API keys, unknown kinds, missing method and invalid answers", async () => {
  const { app, calls } = setup();
  for (const body of [
    { kind: "key", methodId: "key", key: " " },
    { kind: "env", methodId: "env" },
    { kind: "oauth" },
    { kind: "external", methodId: "profile", answer: { nested: {} } },
    { kind: "oauth", methodId: "web", replaceProfile: " " },
  ]) {
    const res = await app.request("/providers/p/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
  }
  expect(calls).toEqual([]);
});

test("status and cancellation route each attempt kind correctly", async () => {
  const { app, calls } = setup();
  for (const kind of ["oauth", "command"]) {
    const res = await app.request(`/providers/p/connection/${kind}/a`);
    expect(await res.json()).toEqual({ status: "failed", message: "Denied" });
    const cancel = await app.request(`/providers/p/connection/${kind}/a`, { method: "DELETE" });
    expect(await cancel.json()).toEqual({ ok: true });
  }
  expect(calls).toEqual([
    ["p", { kind: "oauth", attemptId: "a" }],
    ["p", { kind: "oauth", attemptId: "a" }],
    ["p", { kind: "command", attemptId: "a" }],
    ["p", { kind: "command", attemptId: "a" }],
  ]);
  expect((await app.request("/providers/p/connection/invalid/a")).status).toBe(400);
});

test("older ports report unsupported advanced methods while legacy endpoints still work", async () => {
  const { app, calls } = setup(false);
  expect(
    (
      await app.request("/providers/p/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "command", methodId: "cli" }),
      })
    ).status,
  ).toBe(501);
  expect((await app.request("/providers/p/connection/oauth/a")).status).toBe(501);
  expect((await app.request("/providers/p/connection/oauth/a", { method: "DELETE" })).status).toBe(501);
  expect(
    (
      await app.request("/providers/p/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "test-value" }),
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await app.request("/providers/p/oauth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ methodId: "legacy" }),
      })
    ).status,
  ).toBe(200);
  expect(calls).toEqual([
    ["p", "test-value"],
    ["p", "legacy"],
  ]);
});
