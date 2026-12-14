import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { ClaudeLogin } from "./claude-login.js";
import { createOpenCodeAccounts } from "./accounts-opencode.js";
import type { Host } from "./opencode-client.js";

function setup(response: unknown, native?: ClaudeLogin, listModels?: Host["listModels"]) {
  const calls: { path: string; method: string; body: unknown }[] = [];
  const credentials: { id: string; integrationID: string; label: string; active: boolean; value: { type: "key"; key: string } }[] = [];
  function recordCredential(path: string, init?: RequestInit) {
    if (path.endsWith("/key") || path.endsWith("/external")) {
      const body = JSON.parse(String(init?.body));
      credentials.push({
        id: crypto.randomUUID(),
        integrationID: path.split("/")[3] ?? "",
        label: body.label,
        active: true,
        value: { type: "key", key: "test" },
      });
    }
    if (init?.method === "PATCH") {
      const entry = credentials.find((item) => path.endsWith(item.id));
      if (entry) entry.label = JSON.parse(String(init.body)).label;
    }
  }
  const request: typeof fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === "/api/credential") return Response.json({ data: credentials });
      recordCredential(path, init);
      if (init?.method === "PATCH") return new Response(null, { status: 204 });
      if (init?.method === "DELETE" || path.endsWith("/key") || path.endsWith("/external")) return new Response(null, { status: 204 });
      return Response.json({ data: response });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.test", fetch: request });
  return {
    accounts: createOpenCodeAccounts({
      ...client,
      sessions: client.session,
      close: async () => undefined,
      ...(native ? { claudeLogin: native } : {}),
      ...(listModels ? { listModels } : {}),
    }),
    calls,
    credentials,
  };
}

test("lists enabled current models with all runtime price tiers and deduplicates references", async () => {
  const prices = [
    { input: 0, output: 10, cache: { read: 0.25, write: 2 } },
    { tier: { type: "context" as const, size: 200_000 }, input: 4, output: 20, cache: { read: 0.5, write: 4 } },
  ];
  const model = { providerID: "p", modelID: "m", name: "Model", enabled: true, status: "active", cost: prices };
  const { accounts, calls } = setup([
    model,
    model,
    { ...model, modelID: "disabled", enabled: false },
    { ...model, modelID: "old", status: "deprecated" },
    { ...model, modelID: "unknown", cost: undefined },
    { ...model, modelID: "empty", cost: [] },
  ]);
  expect(await accounts.models()).toEqual([
    { ref: "p/m", provider: "p", name: "Model", prices },
    { ref: "p/unknown", provider: "p", name: "Model" },
    { ref: "p/empty", provider: "p", name: "Model", prices: [] },
  ]);
  expect(calls[0]?.path).toBe("/api/model");
});

test("typed listing preserves request errors and legacy model mapping through recovery", async () => {
  let errors = [{ provider: "claude-agent", message: "/api/model failed (HTTP 503)" }];
  const { accounts } = setup([], undefined, async () => ({
    location: { directory: "/fixture" },
    data: [],
    errors,
  }));
  expect(await accounts.listModels?.()).toEqual({ available: [], errors });
  expect(await accounts.models()).toEqual([]);
  errors = [];
  expect(await accounts.listModels?.()).toEqual({ available: [], errors: [] });
});

test("model listing exposes runtime variant IDs without request settings or duplicates", async () => {
  const { accounts } = setup([
    {
      providerID: "claude-agent",
      modelID: "sonnet",
      name: "Sonnet",
      enabled: true,
      status: "active",
      variants: [{ id: "low" }, { id: "medium", settings: { effort: "medium" } }, { id: "medium" }, { id: "high" }],
    },
    { providerID: "p", modelID: "plain", name: "Plain", enabled: true, status: "active", variants: [] },
  ]);
  expect(await accounts.listModels?.()).toEqual({
    available: [
      { ref: "claude-agent/sonnet", provider: "claude-agent", name: "Sonnet", variants: ["low", "medium", "high"] },
      { ref: "p/plain", provider: "p", name: "Plain", variants: [] },
    ],
    errors: [],
  });
});

test("preserves every method, every OAuth ID, forms and environment names", async () => {
  const { accounts } = setup([
    {
      id: "provider",
      name: "Provider",
      connections: [],
      methods: [
        { type: "key", label: "Personal key", form: [{ type: "string", key: "region", default: "eu" }] },
        { type: "oauth", id: "legacy", label: "Legacy" },
        { type: "oauth", id: "current", label: "Current" },
        { type: "command", id: "cli", label: "CLI", command: ["provider", "login"] },
        { type: "external", id: "profile", label: "Profile", form: [{ type: "boolean", key: "enabled" }] },
        { type: "env", names: ["PROVIDER_KEY"] },
      ],
    },
  ]);
  const [provider] = await accounts.providers();
  expect(provider?.methods.map((method) => method.id)).toEqual(["key", "legacy", "current", "cli", "profile", "env"]);
  expect(provider?.methods[0]?.form?.[0]?.default).toBe("eu");
  expect(provider?.methods[3]?.command).toEqual(["provider", "login"]);
  expect(provider?.methods[5]?.names).toEqual(["PROVIDER_KEY"]);
  expect(provider?.connected).toBe(false);
});

test("expired credentials do not mark a provider connected", async () => {
  const { accounts } = setup([
    { id: "expired", name: "Expired", methods: [], connections: [{ status: { status: "needs_auth" } }] },
    { id: "usable", name: "Usable", methods: [], connections: [{}] },
    { id: "mixed", name: "Mixed", methods: [], connections: [{ status: { status: "needs_auth" } }, {}] },
  ]);
  expect((await accounts.providers()).map((provider) => provider.connected)).toEqual([false, true, true]);
});

test("native Claude support exposes explicit Pro Max login and verified existing-session methods", async () => {
  const native = new ClaudeLogin(() => {
    throw new Error("Listing methods must not start authentication");
  });
  const { accounts } = setup(
    [
      {
        id: "claude-agent",
        name: "Claude Agent",
        connections: [],
        methods: [{ type: "external", id: "claude-login", label: "Claude Code login" }],
      },
    ],
    native,
  );
  const [provider] = await accounts.providers();
  expect(provider?.methods).toEqual([
    { id: "claude-login", kind: "command", label: "Sign in to Claude Pro / Max", command: ["claude", "auth", "login", "--claudeai"] },
    { id: "claude-login-existing", kind: "external", label: "Use shared Claude Code login (not isolated)" },
  ]);
});

test("Anthropic API and Claude Code authentication retain their distinct runtime integrations", async () => {
  const { accounts } = setup([
    { id: "anthropic", name: "Anthropic", connections: [], methods: [{ type: "key" }, { type: "env", names: ["ANTHROPIC_API_KEY"] }] },
    {
      id: "claude-agent",
      name: "Claude Agent",
      connections: [],
      methods: [{ type: "external", id: "claude-login", label: "Claude Code login (claude auth login)" }],
    },
  ]);
  const entries = await accounts.providers();
  expect(entries.map((entry) => entry.id)).toEqual(["anthropic", "claude-agent"]);
  expect(entries[0]?.methods.map((method) => method.kind)).toEqual(["key", "env"]);
  expect(entries[1]?.methods).toEqual([{ id: "claude-login", kind: "external", label: "Claude Code login (claude auth login)" }]);
  expect(entries.flatMap((entry) => entry.methods).some((method) => method.kind === "oauth")).toBe(false);
});

test("key and external methods forward answers to the runtime", async () => {
  const { accounts, calls, credentials } = setup({});
  expect(
    await accounts.connect?.("p", { kind: "key", methodId: "key", key: "test-value", label: "Work", answer: { region: "eu" } }),
  ).toBeNull();
  expect(await accounts.connect?.("p", { kind: "external", methodId: "profile", answer: { profile: "work" } })).toBeNull();
  expect(calls.find((call) => call.path.endsWith("/key"))?.body).toMatchObject({ key: "test-value", answer: { region: "eu" } });
  expect(calls.find((call) => call.path.endsWith("/external"))?.body).toMatchObject({ methodID: "profile", answer: { profile: "work" } });
  expect(credentials[0]?.label).toBe("Work");
  await expect(accounts.connect?.("p", { kind: "key", methodId: "key", key: " " })).rejects.toThrow("API key required");
});

test("OAuth preserves instructions, manual code mode and paste support", async () => {
  const { accounts, calls } = setup({
    attemptID: "a",
    url: "https://provider.test/login",
    instructions: "Enter code ABC",
    mode: "code",
    paste: true,
  });
  expect(await accounts.connect?.("p", { kind: "oauth", methodId: "legacy", label: "Personal", answer: { organization: "team" } })).toEqual(
    {
      kind: "oauth",
      attemptId: "a",
      url: "https://provider.test/login",
      instructions: "Enter code ABC",
      needsCode: true,
      paste: true,
    },
  );
  expect(calls.find((call) => call.path.includes("/oauth"))?.body).toMatchObject({ methodID: "legacy", answer: { organization: "team" } });
});

test("command attempts support start, status and cancellation independently of OAuth", async () => {
  const { accounts, calls } = setup({ attemptID: "a", status: "pending", message: "Approve on device" });
  expect(await accounts.connect?.("p", { kind: "command", methodId: "cli" })).toEqual({ kind: "command", attemptId: "a" });
  expect(await accounts.connectionStatus?.("p", { kind: "command", attemptId: "a" })).toEqual({
    status: "pending",
    message: "Approve on device",
  });
  await accounts.cancelConnection?.("p", { kind: "command", attemptId: "a" });
  expect(calls.filter((call) => !call.path.includes("/credential")).every((call) => call.path.includes("/command"))).toBe(true);
});

test("OAuth status and cancellation retain runtime failures and terminal statuses", async () => {
  for (const response of [{ status: "failed", message: "Denied" }, { status: "expired" }, { status: "complete" }] as const) {
    const { accounts, calls } = setup(response);
    expect(await accounts.connectionStatus?.("p", { kind: "oauth", attemptId: "a" })).toEqual(response);
    await accounts.cancelConnection?.("p", { kind: "oauth", attemptId: "a" });
    expect(calls.every((call) => call.path.includes("/oauth"))).toBe(true);
  }
});

test("profile settings default to off and persist through the host store", async () => {
  const client = OpenCode.make({
    baseUrl: "http://runtime.test",
    fetch: Object.assign(async () => Response.json({ data: [] }), { preconnect: fetch.preconnect }),
  });
  const accounts = createOpenCodeAccounts({ ...client, sessions: client.session, close: async () => undefined });
  expect(await accounts.profileSettings?.()).toEqual({ autoSwitch: false });
  expect(await accounts.setProfileSettings?.({ autoSwitch: true })).toEqual({ autoSwitch: true });
  expect(await accounts.profileSettings?.()).toEqual({ autoSwitch: true });
});
