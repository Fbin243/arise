import type { BoundMcp } from "@arise/sdk/ports";

export type EnvLookup = (name: string) => string | undefined;

export function resolveRefs(refs: Record<string, string>, lookup: EnvLookup): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, ref] of Object.entries(refs)) {
    const name = ref.replace(/^\$\{?/, "").replace(/\}$/, "");
    const value = lookup(name);
    if (value === undefined) throw new Error(`mcp env ${key} references unset variable ${name}`);
    out[key] = value;
  }
  return out;
}

export type McpConfig =
  | { type: "local"; command: string[]; environment: Record<string, string> }
  | { type: "remote"; url: string; headers: Record<string, string> };

export function mcpConfig(m: BoundMcp, lookup: EnvLookup): McpConfig {
  if (m.command !== undefined) return { type: "local", command: [m.command, ...m.args], environment: resolveRefs(m.env, lookup) };
  if (m.url !== undefined) return { type: "remote", url: m.url, headers: resolveRefs(m.headers, lookup) };
  throw new Error(`mcp ${m.id} needs command or url`);
}
