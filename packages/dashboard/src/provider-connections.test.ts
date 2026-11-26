import { expect, test } from "bun:test";
import type { Provider } from "./api";
import { connectionHelp, providerSearchTerms } from "./provider-connections";
import { connectionMethodKey, groupProfiles, groupProviders, providerFamily } from "./provider-groups";
import type { ProviderProfile } from "./api";

const providers: Provider[] = [
  { id: "anthropic", name: "Anthropic", connected: false, methods: [{ kind: "key", id: "key", label: "API key" }] },
  { id: "claude-agent", name: "Claude Agent", connected: false, methods: [{ kind: "external", id: "claude-login", label: "Claude Code login" }] },
  { id: "google", name: "Google", connected: false, methods: [{ kind: "key", id: "key", label: "API key" }] },
  { id: "google-vertex", name: "Vertex", connected: false, methods: [{ kind: "external", id: "google-adc", label: "Google Cloud credentials" }] },
];

test("same-provider integrations merge without losing methods, forms, targets or connection state", () => {
  const groups = groupProviders([...providers, { id: "opencode-go", name: "Go", connected: true, methods: [] }]);
  expect(groups.map((entry) => entry.id)).toEqual(["anthropic", "google", "opencode"]);
  expect(groups[0]?.methods.map((method) => method.integration?.id)).toEqual(["anthropic", "claude-agent"]);
  expect(groups[1]?.methods.map((method) => method.integration?.id)).toEqual(["google", "google-vertex"]);
  expect(groups[2]).toMatchObject({ connected: true, members: ["opencode-go"], name: "OpenCode" });
  expect(groups[0]?.methods.some((method) => method.kind === "oauth")).toBe(false);
  expect(providerFamily("custom")).toEqual({ id: "custom", name: "custom" });
  const keys = groupProviders(providers.map((entry) => ({ ...entry, methods: [{ id: "key", kind: "key", label: "API key", form: [{ key: "project", type: "string", required: true }] }] })));
  expect(new Set(keys[0]?.methods.map(connectionMethodKey)).size).toBe(2);
  expect(keys[0]?.methods[1]?.form).toEqual([{ key: "project", type: "string", required: true }]);
  expect(providers[0]?.methods).toEqual([{ kind: "key", id: "key", label: "API key" }]);
});

test("profile grouping merges families but retains individual activation and credential targets", () => {
  const profiles: ProviderProfile[] = ["anthropic", "claude-agent", "custom"].map((provider, i) => ({
    id: String(i), provider, label: provider, method: "external", active: true, needsAuth: false,
    usage: { status: "unavailable", windows: [], checkedAt: 1 },
  }));
  const groups = groupProfiles(profiles);
  expect(groups.map((group) => group.id)).toEqual(["anthropic", "custom"]);
  expect(groups[0]?.profiles.map((profile) => profile.provider)).toEqual(["anthropic", "claude-agent"]);
  expect(groups[0]?.profiles.every((profile) => profile.active)).toBe(true);
});

test("search makes native Claude login and Google Cloud credentials discoverable under their provider names", () => {
  expect(providerSearchTerms("claude-agent")).toContain("Anthropic");
  expect(providerSearchTerms("google-vertex")).toContain("Google");
  expect(providerSearchTerms("anthropic")).toContain("Claude");
  expect(providerSearchTerms("unknown")).toBe("");
});

test("external credential requirements do not invent OAuth or run commands for the user", () => {
  const external = { kind: "external", id: "claude-login", label: "Claude Code login" } as const;
  expect(connectionHelp("claude-agent", external)).toMatchObject({ command: "claude auth login --claudeai" });
  expect(connectionHelp("claude-agent", external)?.description).toContain("after Pro / Max authentication succeeds");
  expect(connectionHelp("google-vertex", { ...external, id: "google-adc" })?.command).toBe("gcloud auth application-default login");
  expect(connectionHelp("amazon-bedrock", { ...external, id: "aws-profile" })?.description).toContain("aws sso login --profile");
  expect(connectionHelp("unknown", external)).toBeUndefined();
  expect(connectionHelp("anthropic", { ...external, kind: "key" })).toBeUndefined();
});
