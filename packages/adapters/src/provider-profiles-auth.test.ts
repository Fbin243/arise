import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import type { ProfileUsage } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";
import { ProviderProfiles } from "./provider-profiles.js";
import { readProfileUsage } from "./profile-usage.js";

interface Entry {
  id: string;
  integrationID: string;
  label: string;
  active: boolean;
  value: Record<string, unknown>;
}

function setup(entries: Entry[]) {
  const request: typeof fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0]) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/credential") return Response.json({ data: entries });
      if (path === "/api/integration") return Response.json({ data: [] });
      return new Response(null, { status: 204 });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.test", fetch: request });
  const host: Host = { ...client, sessions: client.session, close: async () => undefined };
  return host;
}

function oauth(provider: string, access: string, expires: number): Entry {
  return {
    id: `${provider}-1`,
    integrationID: provider,
    label: provider,
    active: true,
    value: { type: "oauth", methodID: "m", refresh: "r", access, expires },
  };
}

const available: ProfileUsage = {
  status: "available",
  windows: [{ name: "5-hour", usedPercent: 1 }],
  checkedAt: Date.now(),
};

function usageByToken(good: string, seen: string[]) {
  return async (credential: { value: { type: string; access?: string } }): Promise<ProfileUsage> => {
    const token = credential.value.access ?? "";
    seen.push(token);
    if (token === good) return available;
    return { status: "unavailable", windows: [], checkedAt: Date.now(), unauthorized: true, message: "401" };
  };
}

for (const provider of ["openai", "anthropic"]) {
  test(`${provider}: an expired token is reloaded and the refreshed one is used`, async () => {
    const entry = oauth(provider, "stale", Date.now() - 1000);
    const host = setup([entry]);
    const seen: string[] = [];
    const manager = new ProviderProfiles(host, usageByToken("fresh", seen));
    entry.value = { ...entry.value, access: "fresh", expires: Date.now() + 3_600_000 };
    const [profile] = await manager.list();
    expect(profile).toMatchObject({ needsAuth: false, usage: { status: "available" } });
    expect(seen).toEqual(["fresh"]);
  });

  test(`${provider}: a 401 that survives a reload flags the profile as needing sign-in`, async () => {
    const entry = oauth(provider, "dead", Date.now() + 3_600_000);
    const host = setup([entry]);
    const seen: string[] = [];
    const manager = new ProviderProfiles(host, usageByToken("never", seen));
    const [profile] = await manager.list();
    expect(profile?.needsAuth).toBe(true);
    expect(profile?.usage.message).toContain("Sign in again");
    expect(JSON.stringify(profile)).not.toContain("dead");
    entry.value = { ...entry.value, access: "never" };
    manager["usage"].clear();
    expect((await manager.list())[0]?.needsAuth).toBe(false);
  });

  test(`${provider}: a 401 recovers when the runtime stored a new token meanwhile`, async () => {
    const entry = oauth(provider, "old", Date.now() + 3_600_000);
    const host = setup([entry]);
    const seen: string[] = [];
    const base = usageByToken("new", seen);
    const manager = new ProviderProfiles(host, async (credential) => {
      const result = await base(credential);
      entry.value = { ...entry.value, access: "new" };
      return result;
    });
    const [profile] = await manager.list();
    expect(profile).toMatchObject({ needsAuth: false, usage: { status: "available" } });
    expect(seen).toEqual(["old", "new"]);
  });
}

test("a run-time 401 report marks the profile as needing sign-in", async () => {
  const entry = oauth("openai", "tok", Date.now() + 3_600_000);
  const manager = new ProviderProfiles(setup([entry]), async () => available);
  expect((await manager.list())[0]?.needsAuth).toBe(false);
  await manager.reportAuthFailure("openai", entry.id);
  const [profile] = await manager.list();
  expect(profile).toMatchObject({ needsAuth: true, usage: { unauthorized: true } });
});

test("readProfileUsage flags an HTTP 401 as unauthorized for openai and anthropic", async () => {
  const denied: typeof fetch = Object.assign(async () => new Response(null, { status: 401 }), { preconnect: fetch.preconnect });
  for (const integrationID of ["openai", "anthropic"]) {
    const usage = await readProfileUsage({ integrationID, value: { type: "oauth", access: "tok" } }, denied);
    expect(usage).toMatchObject({ status: "unavailable", unauthorized: true });
  }
});
