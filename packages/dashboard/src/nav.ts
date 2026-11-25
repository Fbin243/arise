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
      { tab: "cron", label: "Cron" },
      { tab: "webhooks", label: "Webhooks" },
      { tab: "channels", label: "Channels" },
      { tab: "routes", label: "Routes" },
    ],
  },
  {
    label: "Build",
    items: [
      { tab: "agents", label: "Agents" },
      { tab: "skills", label: "Skills" },
      { tab: "mcps", label: "MCP" },
      { tab: "tools", label: "Tools" },
      { tab: "integrations", label: "Integrations" },
      { tab: "packs", label: "Packs" },
    ],
  },
  {
    label: "Observe",
    items: [
      { tab: "sessions", label: "Sessions" },
      { tab: "analytics", label: "Analytics" },
      { tab: "logs", label: "Logs" },
    ],
  },
  {
    label: "System",
    items: [
      { tab: "config", label: "Config" },
      { tab: "keys", label: "Keys" },
      { tab: "settings", label: "Settings" },
    ],
  },
];

export function navTabOf(tab: Tab): Tab {
  return tab;
}
