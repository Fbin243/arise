import { ToastProvider } from "./components/Toast";
import { useLiveUpdates } from "./live";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConfigPage } from "./pages/ConfigPage";
import { KeysPage } from "./pages/KeysPage";
import { LogsPage } from "./pages/LogsPage";
import { CronPage } from "./pages/CronPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { NotifiersPage } from "./pages/NotifiersPage";
import { QuestsPage } from "./pages/QuestsPage";
import { BotsPage, McpPage, PipelinesPage, SkillsPage, ToolsPage } from "./pages/RegistryPages";
import { SettingsPage } from "./pages/Settings";
import { SessionsPage } from "./pages/SessionsPage";
import type { Route } from "./router";
import { ScopeProvider } from "./scope";
import { Shell } from "./Shell";
import { useRoute } from "./useRoute";
import { WatchersPage } from "./pages/WatchersPage";
import { WebhooksPage } from "./pages/WebhooksPage";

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
    case "cron":
      return <CronPage route={route} />;
    case "webhooks":
      return <WebhooksPage route={route} />;
    case "notifiers":
      return <NotifiersPage route={route} />;
    case "watchers":
      return <WatchersPage route={route} />;
    case "integrations":
      return <IntegrationsPage />;
    case "sessions":
      return <SessionsPage />;
    case "analytics":
      return <AnalyticsPage />;
    case "logs":
      return <LogsPage />;
    case "config":
      return <ConfigPage />;
    case "keys":
      return <KeysPage />;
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
