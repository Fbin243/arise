import type { Tab } from "./router";
import type { IconName } from "./components/Icon";

export interface NavItem {
  tab: Tab;
  label: string;
  icon: IconName;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: "Work",
    items: [
      { tab: "quests", label: "Quests", icon: "list" },
      { tab: "pipelines", label: "Pipelines", icon: "branch" },
      { tab: "triggers", label: "Triggers", icon: "activity" },
      { tab: "cron", label: "Cron", icon: "calendar" },
      { tab: "webhooks", label: "Webhooks", icon: "webhook" },
      { tab: "channels", label: "Channels", icon: "message" },
      { tab: "routes", label: "Routes", icon: "forward" },
    ],
  },
  {
    label: "Build",
    items: [
      { tab: "agents", label: "Agents", icon: "bot" },
      { tab: "skills", label: "Skills", icon: "book" },
      { tab: "mcps", label: "MCP", icon: "blocks" },
      { tab: "tools", label: "Tools", icon: "wrench" },
      { tab: "integrations", label: "Integrations", icon: "code" },
      { tab: "packs", label: "Packs", icon: "package" },
    ],
  },
  {
    label: "Observe",
    items: [
      { tab: "sessions", label: "Sessions", icon: "terminal" },
      { tab: "analytics", label: "Analytics", icon: "chart" },
      { tab: "logs", label: "Logs", icon: "file" },
    ],
  },
  {
    label: "System",
    items: [
      { tab: "config", label: "Config", icon: "braces" },
      { tab: "keys", label: "Keys", icon: "key" },
      { tab: "settings", label: "Preferences", icon: "settings" },
    ],
  },
];

export function navTabOf(tab: Tab): Tab {
  return tab;
}
