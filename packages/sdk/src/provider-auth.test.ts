import { expect, test } from "bun:test";
import type {
  ConnectionAttempt,
  LoginMethod,
  ModelEntry,
  ModelListing,
  ProviderAuthPort,
  ProviderConnect,
  ProviderProfile,
} from "./provider-auth.js";

test("model listing is additive and carries partial errors without changing legacy models", async () => {
  const listing: ModelListing = {
    available: [{ ref: "p/m", provider: "p", name: "Model" }],
    errors: [{ provider: "unavailable", message: "Sign in again" }],
  };
  const legacy: Pick<ProviderAuthPort, "models" | "listModels"> = { models: async () => listing.available };
  expect(await legacy.models()).toEqual(listing.available);
  expect(legacy.listModels).toBeUndefined();
  legacy.listModels = async () => listing;
  expect(await legacy.listModels()).toEqual(listing);
});

test("model contracts preserve optional base and context token rates", () => {
  const model: ModelEntry = {
    ref: "p/m",
    provider: "p",
    name: "Model",
    prices: [
      { input: 0, output: 2, cache: { read: 0, write: 0.5 } },
      { tier: { type: "context", size: 200_000 }, input: 1, output: 4, cache: { read: 0.1, write: 1 } },
    ],
  };
  expect(model.prices?.[0]?.input).toBe(0);
  expect(model.prices?.[1]?.tier?.size).toBe(200_000);
  const unknown: ModelEntry = { ref: "p/u", provider: "p", name: "Unknown" };
  expect(unknown.prices).toBeUndefined();
});

test("model contracts carry provider-specific variants without requiring them for older listings", () => {
  const model: ModelEntry = { ref: "claude-agent/sonnet", provider: "claude-agent", name: "Sonnet", variants: ["low", "medium", "high"] };
  expect(model.variants).toEqual(["low", "medium", "high"]);
  expect({ ref: "p/m", provider: "p", name: "Model" } satisfies ModelEntry).not.toHaveProperty("variants");
});

test("provider contract represents every runtime method without losing legacy identifiers or forms", () => {
  const methods: LoginMethod[] = [
    { id: "key", kind: "key", label: "API key", form: [{ key: "region", type: "string", required: true }] },
    { id: "legacy-login", kind: "oauth", label: "Legacy subscription" },
    { id: "browser", kind: "oauth", label: "Browser subscription" },
    { id: "cli", kind: "command", label: "CLI", command: ["provider", "login"] },
    { id: "profile", kind: "external", label: "Profile", form: [{ key: "profile", type: "string" }] },
    { id: "env", kind: "env", label: "Environment", names: ["PROVIDER_API_KEY"] },
  ];
  const input: ProviderConnect = {
    kind: "external",
    methodId: "profile",
    answer: { profile: "default", enabled: false, count: 2, scopes: ["read"] },
  };
  const attempt: ConnectionAttempt = { kind: "command", attemptId: "attempt" };
  expect(methods.map((method) => method.kind)).toEqual(["key", "oauth", "oauth", "command", "external", "env"]);
  expect(input.answer?.["enabled"]).toBe(false);
  expect(attempt.kind).toBe("command");
});

test("profile contracts represent active accounts, quota windows and unavailable quota explicitly", () => {
  const profile: ProviderProfile = {
    id: "profile",
    provider: "provider",
    label: "Work",
    method: "oauth",
    active: true,
    needsAuth: false,
    usage: { status: "available", windows: [{ name: "Primary", usedPercent: 25, resetsAt: 200_000 }], checkedAt: 100 },
  };
  const input: ProviderConnect = { kind: "oauth", methodId: "browser", label: profile.label };
  expect(input.label).toBe("Work");
  expect(profile.usage.windows[0]?.usedPercent).toBe(25);
  expect({ ...profile.usage, status: "unavailable", windows: [] }).toMatchObject({ status: "unavailable", windows: [] });
});
