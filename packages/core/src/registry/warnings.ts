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
