import type { Registries } from "./load.js";

export function deprecatedChannelWarnings(r: Registries): string[] {
  const out: string[] = [];
  for (const e of r.channels.values()) {
    if (e.enabled && e.value.receive !== undefined) {
      out.push(`channel ${e.id}: "receive" is ignored and will be removed; use a webhook plus routes to receive requests`);
    }
  }
  return out;
}

export function agentToolWarnings(r: Registries, runtimeToggles: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const e of r.agents.values()) {
    if (!e.enabled) continue;
    for (const key of Object.keys(e.value.runtimeOptions.opencode.tools)) {
      const tool = r.tools.get(key);
      if (tool === undefined && !runtimeToggles.has(key)) {
        out.push(`agent ${e.id}: unknown tool "${key}" in runtimeOptions.opencode.tools (not in tools/ and not an OpenCode toggle)`);
      } else if (tool !== undefined && !tool.enabled) {
        out.push(`agent ${e.id}: tool "${key}" in runtimeOptions.opencode.tools is disabled`);
      }
    }
  }
  return out;
}
