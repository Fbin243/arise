export type Tab =
  | "quests"
  | "pipelines"
  | "agents"
  | "skills"
  | "mcps"
  | "tools"
  | "guardrails"
  | "triggers"
  | "analytics"
  | "logs"
  | "cron"
  | "webhooks"
  | "channels"
  | "routes"
  | "config"
  | "keys"
  | "extensions"
  | "settings"
  | "error";

export interface Route {
  tab: Tab;
  id: string | null;
}

export const TABS: Tab[] = [
  "quests",
  "pipelines",
  "agents",
  "skills",
  "mcps",
  "tools",
  "guardrails",
  "triggers",
  "analytics",
  "logs",
  "cron",
  "webhooks",
  "channels",
  "routes",
  "config",
  "keys",
  "extensions",
  "settings",
  "error",
];

export const DEFAULT_ROUTE: Route = { tab: "quests", id: null };

function isTab(value: string): value is Tab {
  return TABS.some((t) => t === value);
}

function decode(value: string): string | null {
  if (value === "") return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseHash(hash: string): Route {
  const trimmed = hash.replace(/^#\/?/, "").split("?")[0] ?? "";
  const [head = "", ...rest] = trimmed.split("/");
  if (head === "integrations" || head === "packs") return { tab: "extensions", id: decode(rest.join("/")) };
  if (head === "sessions") return { tab: "quests", id: null };
  if (head === "watchers") return { tab: "cron", id: decode(rest.join("/")) };
  if (head === "") return DEFAULT_ROUTE;
  if (!isTab(head)) return { tab: "error", id: trimmed };
  return { tab: head, id: decode(rest.join("/")) };
}

export function buildHash(tab: Tab, id: string | null = null): string {
  return id === null ? `#/${tab}` : `#/${tab}/${encodeURIComponent(id)}`;
}

export function navigate(tab: Tab, id: string | null = null): void {
  window.location.hash = buildHash(tab, id);
}

export function routeEquals(a: Route, b: Route): boolean {
  return a.tab === b.tab && a.id === b.id;
}
