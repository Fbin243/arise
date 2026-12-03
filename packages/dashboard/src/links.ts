import { webAddress } from "./link-destination";

export interface FactLink {
  key: string;
  label: string;
  href: string;
}

const NAMES: Record<string, string> = { ticket: "Ticket", repo: "Repository", pr: "Pull request", mr: "Merge request" };

function labelOf(name: string, facts: Record<string, unknown>): string {
  const base = NAMES[name] ?? name;
  const key = facts[`${name}.key`];
  return typeof key === "string" && key.length > 0 ? `${base} ${key}` : base;
}

export function factLinks(facts: Record<string, unknown>): FactLink[] {
  const links: FactLink[] = [];
  for (const [key, value] of Object.entries(facts)) {
    if (!key.endsWith(".url") || typeof value !== "string") continue;
    const href = webAddress(value)?.href ?? value;
    const name = key.slice(0, -4);
    links.push({ key, label: labelOf(name, facts), href });
  }
  const rank = (k: string) => (k === "ticket.url" ? 0 : 1);
  return links.sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
}
