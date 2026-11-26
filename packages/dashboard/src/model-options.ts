export function groupModels(refs: string[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const ref of refs) {
    const provider = providerFamily(ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "other").id;
    out.set(provider, [...(out.get(provider) ?? []), ref]);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
}
import { providerFamily } from "./provider-groups";
