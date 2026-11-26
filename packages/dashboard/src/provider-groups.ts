import type { Provider, ProviderProfile } from "./api";
import { methodKey } from "./provider-form";

const families = [
  { id: "openai", name: "OpenAI", members: ["openai"] },
  { id: "anthropic", name: "Anthropic", members: ["anthropic", "claude-agent"] },
  { id: "google", name: "Google", members: ["google", "google-vertex"] },
  { id: "opencode", name: "OpenCode", members: ["opencode", "opencode-go"] },
  { id: "github-copilot", name: "GitHub Copilot", members: ["github-copilot", "github-copilot-enterprise"] },
];

export type ConnectionMethod = Provider["methods"][number] & { integration?: { id: string; name: string } };
export type ProviderGroup = Omit<Provider, "methods"> & { methods: ConnectionMethod[]; members: string[] };

export function providerFamily(id: string): { id: string; name: string } {
  const family = families.find((entry) => entry.members.includes(id));
  return family ? { id: family.id, name: family.name } : { id, name: id };
}

export function connectionMethodKey(method: ConnectionMethod): string {
  return JSON.stringify([method.integration?.id ?? "", methodKey(method)]);
}

export function groupProviders(providers: Provider[]): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const provider of providers) {
    const family = providerFamily(provider.id);
    let group = groups.get(family.id);
    if (!group) {
      group = { id: family.id, name: family.name === family.id ? provider.name : family.name, connected: false, members: [], methods: [] };
      groups.set(family.id, group);
    }
    group.connected ||= provider.connected;
    group.members.push(provider.id);
    group.methods.push(...provider.methods.map((method) => ({ ...method, integration: { id: provider.id, name: provider.name } })));
  }
  return [...groups.values()];
}

export function groupProfiles(profiles: ProviderProfile[]): { id: string; name: string; profiles: ProviderProfile[] }[] {
  const groups = new Map<string, { id: string; name: string; profiles: ProviderProfile[] }>();
  for (const profile of profiles) {
    const family = providerFamily(profile.provider);
    let group = groups.get(family.id);
    if (!group) {
      group = { ...family, profiles: [] };
      groups.set(family.id, group);
    }
    group.profiles.push(profile);
  }
  return [...groups.values()];
}
