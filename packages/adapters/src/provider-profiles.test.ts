import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { ProviderProfiles, isQuotaError, providerProfiles } from "./provider-profiles.js";
import { memoryProfileSettings } from "./profile-settings.js";
import type { ProfileUsage } from "@arise/sdk/ports";
import { ClaudeAccounts } from "./claude-accounts.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Host } from "./opencode-client.js";

function setup(
  readUsage: (credential: Awaited<ReturnType<Host["credential"]["list"]>>[number]) => Promise<ProfileUsage>,
  provider = "openai",
  autoSwitch = true,
  accounts?: ClaudeAccounts,
) {
  const credentials = [
    { id: "a", integrationID: provider, label: "Personal", active: true, value: { type: "key", key: "test-secret" } },
    { id: "b", integrationID: provider, label: "Work", active: false, value: { type: "key", key: "test-secret" } },
    { id: "c", integrationID: "other", label: "Other", active: true, value: { type: "key", key: "test-secret" } },
  ];
  const calls: string[] = [];
  const request: typeof fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path === "/api/credential") return Response.json({ data: credentials });
      if (path === "/api/integration") return Response.json({ data: [] });
      if (path.endsWith("/activate")) {
        const id = path.split("/")[3];
        for (const credential of credentials) if (credential.integrationID === provider) credential.active = credential.id === id;
      }
      return new Response(null, { status: 204 });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.test", fetch: request });
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    ...(accounts === undefined
      ? {}
      : {
          nativeAccounts: accounts,
          withProvider: <T>(_provider: string, _credential: string | undefined, run: () => Promise<T>) => run(),
        }),
  };
  return { manager: new ProviderProfiles(host, readUsage, memoryProfileSettings({ autoSwitch })), calls, host, credentials };
}

const unknownUsage = async (): Promise<ProfileUsage> => ({ status: "unavailable", windows: [], checkedAt: Date.now() });

test("profile lists contain labels and derived state but no raw secrets", async () => {
  const { manager, host, calls } = setup(unknownUsage);
  const profiles = await manager.list();
  expect(profiles).toHaveLength(3);
  expect(profiles[0]).toMatchObject({ label: "Personal", active: true, needsAuth: false, method: "key" });
  expect(JSON.stringify(profiles)).not.toContain("test-secret");
  expect(providerProfiles(host)).toBe(providerProfiles(host));
  await manager.rename("openai", "a", "New label");
  expect(calls).toContain("PATCH /api/credential/a");
  await expect(manager.activate("other", "a")).rejects.toThrow("does not belong");
  await expect(manager.remove("other", "a")).rejects.toThrow("does not belong");
  await manager.remove("openai", "a");
  expect(calls).toContain("DELETE /api/credential/a");
});

test("native Claude entries cannot pretend to rotate independent accounts in a shared host login", async () => {
  const { manager, calls } = setup(unknownUsage, "claude-agent");
  expect(await manager.prepare("claude-agent", { message: "usage_limit_reached", status: 429 })).toBe("a");
  expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
});

test("isolated Claude accounts without transfer support never auto-rotate", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-profiles-"));
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    let reads = 0;
    const fixture = setup(
      async (credential) => ({
        status: credential.integrationID === "claude-agent" && reads++ === 0 ? "exhausted" : "available",
        windows: [],
        checkedAt: Date.now(),
      }),
      "claude-agent",
      true,
      accounts,
    );
    expect(
      (await fixture.manager.list()).slice(0, 2).map((profile) => ({
        id: profile.id,
        usage: profile.usage.status,
        needsAuth: profile.needsAuth,
      })),
    ).toEqual([
      { id: "a", usage: "exhausted", needsAuth: false },
      { id: "b", usage: "available", needsAuth: false },
    ]);
    expect(await fixture.manager.prepare("claude-agent")).toBe("a");
    expect(fixture.calls.some((call) => call.endsWith("/activate"))).toBe(false);
    const error = { message: "usage_limit_reached", status: 429 };
    expect(await fixture.manager.report("claude-agent", error, "a")).toBeUndefined();
    expect((await fixture.manager.list()).find((profile) => profile.id === "b")?.usage.status).toBe("available");
    expect(await fixture.manager.report("claude-agent", error, "b")).toBeUndefined();
    expect(fixture.calls.filter((call) => call.endsWith("/activate"))).toHaveLength(0);
    expect((await fixture.manager.list()).find((profile) => profile.id === "a")?.usage.message).toContain("Isolated Claude Code account.");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("transfer-capable Claude hosts switch isolated accounts and reuse an already active eligible target", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-rotation-"));
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const f = setup(unknownUsage, "claude-agent", true, accounts);
    f.host.switchNativeAccount = async () => undefined;
    const error = { message: "Claude Code subscription limit reached." };
    expect(await f.manager.report("claude-agent", error, "a")).toBe("b");
    expect(await f.manager.report("claude-agent", error, "a")).toBe("b");
    expect(f.calls.filter((call) => call.endsWith("/activate"))).toEqual(["POST /api/credential/b/activate"]);
    expect((await f.manager.list()).find((profile) => profile.id === "b")?.usage.status).toBe("unavailable");
    expect(await f.manager.report("claude-agent", error, "b")).toBeUndefined();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("native preflight skips exhausted accounts and ranks isolated candidates by available quota", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-preflight-"));
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b", "d"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const f = setup(
      async (credential) => ({
        status: credential.id === "a" ? "exhausted" : "available",
        windows: [{ name: "5-hour", usedPercent: credential.id === "b" ? 80 : 20 }],
        checkedAt: Date.now(),
      }),
      "claude-agent",
      true,
      accounts,
    );
    f.credentials.push({ id: "d", integrationID: "claude-agent", label: "Work 2", active: false, value: { type: "key", key: "fake" } });
    f.host.switchNativeAccount = async () => undefined;
    expect(await f.manager.prepare("claude-agent")).toBe("d");
    expect(await f.manager.prepare("claude-agent")).toBe("d");
    expect(f.calls.filter((call) => call.endsWith("/activate"))).toEqual(["POST /api/credential/d/activate"]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("native automatic switching excludes shared and unauthenticated profiles and respects the off toggle", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-exclusions-"));
  try {
    const accounts = new ClaudeAccounts(root);
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const f = setup(unknownUsage, "claude-agent", true, accounts);
    f.host.switchNativeAccount = async () => undefined;
    const error = { message: "usage_limit_reached", status: 429 };
    expect(await f.manager.report("claude-agent", error, "a")).toBeUndefined();
    accounts.bind("b", join(accounts.root, crypto.randomUUID(), "claude"));
    f.host.nativeAuth = async (id) => id !== "b";
    expect(await f.manager.report("claude-agent", error, "a")).toBeUndefined();
    f.host.nativeAuth = async () => true;
    f.manager.updateSettings({ autoSwitch: false });
    expect(await f.manager.report("claude-agent", error, "a")).toBeUndefined();
    expect(f.calls.some((call) => call.endsWith("/activate"))).toBe(false);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("legacy accounts, unverified namespaces and the off toggle cannot become native rotation candidates", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-profiles-"));
  try {
    const accounts = new ClaudeAccounts(root);
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const fixture = setup(
      async (credential) => ({
        status: credential.integrationID === "claude-agent" ? "exhausted" : "available",
        windows: [],
        checkedAt: Date.now(),
      }),
      "claude-agent",
      true,
      accounts,
    );
    expect(await fixture.manager.prepare("claude-agent")).toBe("a");
    expect(fixture.calls.some((call) => call.endsWith("/activate"))).toBe(false);
    expect((await fixture.manager.list()).find((profile) => profile.id === "b")?.usage.message).toContain("Shared Claude Code login");
    accounts.bind("b", join(accounts.root, crypto.randomUUID(), "claude"));
    const noRouting = { ...fixture.host };
    delete noRouting.withProvider;
    const unsupported = new ProviderProfiles(
      noRouting,
      (credential) =>
        Promise.resolve({
          status: credential.id === "a" ? "exhausted" : "available",
          windows: [],
          checkedAt: Date.now(),
        }),
      memoryProfileSettings({ autoSwitch: true }),
    );
    expect(await unsupported.prepare("claude-agent")).toBe("a");
    const off = setup(unknownUsage, "claude-agent", false, accounts);
    await off.manager.report("claude-agent", { message: "usage_limit_reached", status: 429 }, "a");
    expect(await off.manager.prepare("claude-agent")).toBe("a");
    expect(off.calls.some((call) => call.endsWith("/activate"))).toBe(false);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("native quota requires manual selection even when another account has better available quota", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-ranking-"));
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b", "d"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const fixture = setup(unknownUsage, "claude-agent", true, accounts);
    fixture.credentials.push(
      { id: "d", integrationID: "claude-agent", label: "Sooner", active: false, value: { type: "key", key: "fake" } },
      { id: "shared", integrationID: "claude-agent", label: "Shared", active: false, value: { type: "key", key: "fake" } },
    );
    const now = Date.now();
    const manager = new ProviderProfiles(
      fixture.host,
      (credential) =>
        Promise.resolve({
          status: "available",
          windows: [
            {
              name: "5-hour",
              usedPercent: credential.id === "shared" ? 0 : 80,
              resetsAt: credential.id === "shared" ? now + 1 : now + 60_000,
            },
            { name: "Weekly", usedPercent: credential.id === "b" ? 90 : 80, resetsAt: now + 604_800_000 },
          ],
          checkedAt: now,
        }),
      memoryProfileSettings({ autoSwitch: true }),
    );
    const error = { message: "Claude Code subscription limit reached." };
    expect(await manager.report("claude-agent", error, "a")).toBeUndefined();
    expect(await manager.prepare("claude-agent")).toBe("a");
    expect(fixture.calls.some((call) => call.endsWith("/activate"))).toBe(false);
    await manager.activate("claude-agent", "d");
    expect(await manager.prepare("claude-agent")).toBe("d");
    expect(await manager.report("claude-agent", error, "a")).toBeUndefined();
    expect(fixture.calls.filter((call) => call.endsWith("/activate"))).toEqual(["POST /api/credential/d/activate"]);
    expect((await manager.list()).find((profile) => profile.id === "d")?.usage.status).toBe("available");
    expect((await manager.list()).find((profile) => profile.id === "a")?.usage.status).toBe("exhausted");
    expect(await manager.report("claude-agent", error, "d")).toBeUndefined();
    expect(await manager.prepare("claude-agent")).toBe("d");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("all exhausted profiles stay blocked without submitting or replaying a task", async () => {
  let reads = 0;
  const { manager, calls } = setup(async (credential) => {
    reads += 1;
    return { status: credential.integrationID === "openai" ? "exhausted" : "available", windows: [], checkedAt: Date.now() };
  });
  await manager.prepare("openai");
  expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
  expect(reads).toBe(3);
  await manager.prepare("openai");
  expect(reads).toBe(3);
  expect(calls.some((call) => call.includes("/prompt"))).toBe(false);
});

test("a known exhausted profile switches to an available profile in the same provider", async () => {
  let reads = 0;
  const { manager, calls } = setup(async () => ({
    status: reads++ === 0 ? "exhausted" : "available",
    windows: [],
    checkedAt: Date.now(),
  }));
  expect(await manager.prepare("openai")).toBe("b");
  expect(calls).toContain("POST /api/credential/b/activate");
  expect(await manager.prepare("openai")).toBe("b");
});

test("explicit quota errors rotate once per exhausted profile and leave other providers untouched", async () => {
  for (const error of [
    { message: "credit balance is too low", status: 400 },
    { message: "billing_hard_limit_reached", status: 402 },
    { message: "quota_exceeded", status: 403 },
  ])
    expect(isQuotaError(error)).toBe(true);
  const { manager, calls } = setup(unknownUsage);
  const error = { type: "provider", message: "insufficient_quota", status: 429 };
  await manager.prepare("openai", error);
  expect(calls).toContain("POST /api/credential/b/activate");
  expect((await manager.list()).find((profile) => profile.id === "a")?.usage.status).toBe("exhausted");
  await manager.prepare("openai", error);
  expect(calls.filter((call) => call.endsWith("/activate"))).toHaveLength(1);
  expect((await manager.list()).find((profile) => profile.id === "c")?.active).toBe(true);
});

test("OpenCode quota errors carrying the status only in the response body rotate profiles", async () => {
  const body = JSON.stringify({
    type: "error",
    error: { type: "usage_limit_reached", message: "The usage limit has been reached" },
    status_code: 429,
  });
  const error = { type: "provider.quota", message: "The usage limit has been reached", response: { body } };
  expect(isQuotaError(error)).toBe(true);
  expect(isQuotaError({ ...error, response: { body: JSON.stringify({ status_code: 401, error: { type: "usage_limit_reached" } }) } })).toBe(
    false,
  );
  expect(isQuotaError({ type: "unknown", message: "usage_limit_reached", response: { body: "not json" } })).toBe(false);
  const { manager, calls } = setup(unknownUsage);
  await manager.prepare("openai", error);
  expect(calls).toContain("POST /api/credential/b/activate");
});

test("concurrent failures from the old profile cannot exhaust the newly active profile", async () => {
  const { manager, calls } = setup(unknownUsage);
  const error = { type: "provider", message: "usage_limit_reached", status: 429 };
  await Promise.all([manager.prepare("openai", error, "a"), manager.prepare("openai", error, "a")]);
  expect(calls.filter((call) => call.endsWith("/activate"))).toEqual(["POST /api/credential/b/activate"]);
  expect((await manager.list()).find((profile) => profile.id === "b")?.usage.status).toBe("unavailable");
});

test("concurrent usage readers share the same in-flight quota requests", async () => {
  let reads = 0;
  const pending = Promise.withResolvers<ProfileUsage>();
  const { manager } = setup(() => {
    reads += 1;
    return pending.promise;
  });
  const first = manager.list();
  const second = manager.list();
  await Bun.sleep(10);
  pending.resolve(await unknownUsage());
  expect(await first).toHaveLength(3);
  expect(await second).toHaveLength(3);
  expect(reads).toBe(3);
});

test("transient rate limits, auth failures and arbitrary error text do not rotate profiles", async () => {
  const { manager, calls } = setup(unknownUsage);
  for (const error of [
    { type: "rate", message: "too many requests", status: 429 },
    { type: "auth", message: "insufficient_quota", status: 401 },
    { type: "invalid", message: "invalid request", status: 400 },
    { type: "permission", message: "access denied", status: 403 },
    { type: "unknown", message: "insufficient_quota" },
  ]) {
    expect(isQuotaError(error)).toBe(false);
    await manager.prepare("openai", error);
  }
  expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
});

test("with auto-switch off quota errors mark exhaustion but never activate another profile", async () => {
  const { manager, calls } = setup(unknownUsage, "openai", false);
  const error = { type: "provider", message: "usage_limit_reached", status: 429 };
  expect(await manager.prepare("openai", error, "a")).toBe("a");
  expect(await manager.report("openai", error, "a")).toBeUndefined();
  expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
  expect((await manager.list()).find((profile) => profile.id === "a")?.usage.status).toBe("exhausted");
  expect(await manager.prepare("openai")).toBe("a");
  expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
});

test("reports name the new credential only when a switch happened", async () => {
  const { manager, calls } = setup(unknownUsage);
  const error = { type: "provider", message: "usage_limit_reached", status: 429 };
  expect(await manager.report("openai", error, "a")).toBe("b");
  expect(await manager.report("openai", error, "a")).toBe("b");
  expect(calls.filter((call) => call.endsWith("/activate"))).toHaveLength(1);
  expect(await manager.report("openai", error, "b")).toBeUndefined();
  expect(await manager.report("missing", error, "a")).toBeUndefined();
});

test("a shared host login is never reported as switched", async () => {
  const { manager } = setup(unknownUsage, "claude-agent");
  expect(await manager.report("claude-agent", { message: "usage_limit_reached", status: 429 }, "a")).toBeUndefined();
  expect(await manager.report("claude-agent", { message: "usage_limit_reached", status: 429 }, "z")).toBeUndefined();
});

test("settings read and write through the store and default to off", async () => {
  const { manager } = setup(unknownUsage, "openai", false);
  expect(manager.settings()).toEqual({ autoSwitch: false });
  expect(manager.updateSettings({ autoSwitch: true })).toEqual({ autoSwitch: true });
  expect(manager.settings()).toEqual({ autoSwitch: true });
});

test("the host settings store backs the shared manager", async () => {
  const { host } = setup(unknownUsage);
  const store = memoryProfileSettings({ autoSwitch: true });
  expect(providerProfiles({ ...host, profileSettings: store }).settings()).toEqual({ autoSwitch: true });
});

test("a failed selection does not block later selections for the same provider", async () => {
  let fail = true;
  const { manager } = setup(async () => {
    if (fail) throw new Error("usage endpoint down");
    return { status: "available", windows: [], checkedAt: Date.now() };
  });
  await expect(manager.prepare("openai")).rejects.toThrow("usage endpoint down");
  fail = false;
  expect(await manager.prepare("openai")).toBe("a");
});

test("ChatGPT and Claude rotate to the nearest reset without crossing provider boundaries", async () => {
  for (const provider of ["openai", "anthropic"]) {
    const reset = Date.now() + 60_000;
    let reads = 0;
    const { manager, calls, credentials } = setup(
      async (credential) => ({
        status: "available",
        windows: [
          {
            name: "5-hour",
            usedPercent: credential.integrationID === provider ? 90 : 0,
            resetsAt: ++reads === 2 ? reset + 60_000 : reset,
          },
          {
            name: "Weekly",
            usedPercent: credential.integrationID === provider ? 95 : 0,
            resetsAt: reset + 604_800_000,
          },
        ],
        checkedAt: Date.now(),
      }),
      provider,
    );
    credentials.push(
      { id: "d", integrationID: provider, label: "Sooner", active: false, value: { type: "key", key: "test-secret" } },
      { id: "e", integrationID: "other", label: "Foreign", active: false, value: { type: "key", key: "test-secret" } },
    );
    expect(await manager.prepare(provider, { message: "usage_limit_reached", status: 429 }, "a")).toBe("d");
    expect(calls.filter((call) => call.endsWith("/activate"))).toEqual(["POST /api/credential/d/activate"]);
    expect(await manager.prepare(provider)).toBe("d");
    expect((await manager.list()).find((profile) => profile.id === "c")?.active).toBe(true);
  }
});

test("rotation resolves reset ties by greatest remaining quota for ChatGPT and Claude", async () => {
  for (const provider of ["openai", "anthropic"]) {
    const reset = Date.now() + 60_000;
    let reads = 0;
    const { manager, credentials } = setup(
      async () => ({
        status: "available",
        windows: [{ name: "Weekly", usedPercent: ++reads === 4 ? 20 : 90, resetsAt: reset }],
        checkedAt: Date.now(),
      }),
      provider,
    );
    credentials.push({
      id: "d",
      integrationID: provider,
      label: "More remaining",
      active: false,
      value: { type: "key", key: "test-secret" },
    });
    expect(await manager.report(provider, { message: "usage_limit_reached", status: 429 }, "a")).toBe("d");
    expect((await manager.list()).find((profile) => profile.id === "a")?.usage.status).toBe("exhausted");
  }
});

test("measured ranking cannot enable rotation when the toggle is off", async () => {
  for (const provider of ["openai", "anthropic", "claude-agent"]) {
    const { manager, calls } = setup(
      async () => ({
        status: "available",
        windows: [{ name: "5-hour", usedPercent: 10, resetsAt: Date.now() + 60_000 }],
        checkedAt: Date.now(),
      }),
      provider,
      false,
    );
    expect(await manager.report(provider, { message: "usage_limit_reached", status: 429 }, "a")).toBeUndefined();
    expect(calls.some((call) => call.endsWith("/activate"))).toBe(false);
  }
});
