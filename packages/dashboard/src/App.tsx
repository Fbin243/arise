import { ToastProvider } from "./components/Toast";
import { useLiveUpdates } from "./live";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConfigPage } from "./pages/ConfigPage";
import { KeysPage } from "./pages/KeysPage";
import { LogsPage } from "./pages/LogsPage";
import { PluginsPage } from "./pages/PluginsPage";
import { QuestsPage } from "./pages/QuestsPage";
import { BotsPage, McpPage, PipelinesPage, SkillsPage, ToolsPage, WatchersPage } from "./pages/RegistryPages";
import { SettingsPage } from "./pages/Settings";
import { SchedulesPage } from "./pages/SchedulesPage";
import { SessionsPage } from "./pages/SessionsPage";
import type { Route } from "./router";
import { ScopeProvider } from "./scope";
import { Shell } from "./Shell";
import { useRoute } from "./useRoute";

function Page({ route }: { route: Route }) {
  switch (route.tab) {
    case "quests":
      return <QuestsPage route={route} />;
    case "pipelines":
      return <PipelinesPage route={route} />;
    case "bots":
      return <BotsPage route={route} />;
    case "skills":
      return <SkillsPage route={route} />;
    case "mcps":
      return <McpPage route={route} />;
    case "tools":
      return <ToolsPage route={route} />;
    case "watchers":
    case "triggers":
      return <WatchersPage route={route} />;
    case "sessions":
      return <SessionsPage />;
    case "analytics":
      return <AnalyticsPage />;
    case "logs":
      return <LogsPage />;
    case "schedules":
      return <SchedulesPage />;
    case "config":
      return <ConfigPage />;
    case "keys":
      return <KeysPage />;
    case "plugins":
      return <PluginsPage />;
    case "settings":
      return <SettingsPage />;
  }
}

export function App() {
  useLiveUpdates();
  const route = useRoute();
  return (
    <ScopeProvider>
      <ToastProvider>
        <Shell route={route}>
          <Page route={route} />
        </Shell>
      </ToastProvider>
    </ScopeProvider>
  );
}
