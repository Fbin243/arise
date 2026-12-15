export function groupModels(refs: string[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const ref of refs) {
    const provider = providerFamily(ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "other").id;
    const group = out.get(provider);
    if (group) group.push(ref);
    else out.set(provider, [ref]);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
}
import { providerFamily } from "./provider-groups";
