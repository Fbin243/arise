import type { Tab } from "./router";

export interface NavItem {
  tab: Tab;
  label: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: "Work",
    items: [
      { tab: "quests", label: "Quests" },
      { tab: "pipelines", label: "Pipelines" },
    ],
  },
  {
    label: "Build",
    items: [
      { tab: "bots", label: "Bots" },
      { tab: "skills", label: "Skills" },
      { tab: "mcps", label: "MCP" },
      { tab: "tools", label: "Tools" },
      { tab: "watchers", label: "Watchers" },
    ],
  },
  {
    label: "Observe",
    items: [
      { tab: "sessions", label: "Sessions" },
      { tab: "analytics", label: "Analytics" },
      { tab: "logs", label: "Logs" },
      { tab: "schedules", label: "Schedules" },
    ],
  },
  {
    label: "System",
    items: [
      { tab: "config", label: "Config" },
      { tab: "keys", label: "Keys" },
      { tab: "plugins", label: "Plugins" },
      { tab: "settings", label: "Settings" },
    ],
  },
];

export function navTabOf(tab: Tab): Tab {
  return tab === "triggers" ? "watchers" : tab;
}

export function navGroupOf(tab: Tab): string | null {
  const target = navTabOf(tab);
  return NAV.find((g) => g.items.some((i) => i.tab === target))?.label ?? null;
}
