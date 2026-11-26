import { expect, test } from "bun:test";
import type { ConnectionAttempt, LoginMethod, ProviderConnect, ProviderProfile } from "./provider-auth.js";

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
