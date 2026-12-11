import { type ReactNode, useEffect, useState } from "react";
import { ConfigDraftContext, ConfigDraftStore } from "./config-draft";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NAV, navTabOf } from "./nav";
import { ToastProvider } from "./components/Toast";
import { ScrollIndicator } from "./components/ScrollIndicator";
import { AriseChat } from "./components/AriseChat";
import { useLiveUpdates } from "./live";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConfigPage } from "./pages/ConfigPage";
import { KeysPage } from "./pages/KeysPage";
import { LogsPage } from "./pages/LogsPage";
import { CronPage } from "./pages/CronPage";
import { ChannelsPage } from "./pages/ChannelsPage";
import { QuestsPage } from "./pages/QuestsPage";
import { ChatPage } from "./pages/ChatPage";
import { AgentsPage, McpPage, PipelinesPage, SkillsPage, ToolsPage } from "./pages/RegistryPages";
import { SettingsPage } from "./pages/Settings";
import type { Route } from "./router";
import { ScopeProvider, useScope } from "./scope";
import { Shell } from "./Shell";
import { useRoute } from "./use-route";
import { GuardrailsPage } from "./pages/GuardrailsPage";
import { TriggersPage } from "./pages/TriggersPage";
import { WebhooksPage } from "./pages/WebhooksPage";
import { RoutesPage } from "./pages/RoutesPage";
import { ExtensionsPage } from "./pages/ExtensionsPage";
import { SessionGate } from "./components/SessionGate";
import { ErrorPage } from "./pages/ErrorPage";
import { startDismissals } from "./dismissal";

function Page({ route }: { route: Route }) {
  switch (route.tab) {
    case "quests":
      return <QuestsPage route={route} />;
    case "chat":
      return <ChatPage route={route} />;
    case "pipelines":
      return <PipelinesPage route={route} />;
    case "agents":
      return <AgentsPage route={route} />;
    case "skills":
      return <SkillsPage route={route} />;
    case "mcps":
      return <McpPage route={route} />;
    case "tools":
      return <ToolsPage route={route} />;
    case "triggers":
      return <TriggersPage route={route} />;
    case "guardrails":
      return <GuardrailsPage route={route} />;
    case "cron":
      return <CronPage route={route} />;
    case "webhooks":
      return <WebhooksPage route={route} />;
    case "routes":
      return <RoutesPage />;
    case "channels":
      return <ChannelsPage route={route} />;
    case "extensions":
      return <ExtensionsPage route={route} />;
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
    case "error":
      return <ErrorPage kind={route.id === null ? "render" : "not-found"} />;
  }
}

function titleOf(route: Route): string {
  const tab = navTabOf(route.tab);
  const item = NAV.flatMap((g) => g.items).find((i) => i.tab === tab);
  return item ? `${item.label} · Arise` : "Arise";
}

export function ConfigDraftProvider({ children }: { children: ReactNode }) {
  const { scope } = useScope();
  const [owner, setOwner] = useState(() => ({ scope, store: new ConfigDraftStore() }));
  if (owner.scope.scope !== scope.scope || owner.scope.repo !== scope.repo) {
    setOwner({ scope, store: new ConfigDraftStore() });
  }
  return <ConfigDraftContext.Provider value={owner.store}>{children}</ConfigDraftContext.Provider>;
}

function AuthenticatedApp() {
  useLiveUpdates();
  const route = useRoute();
  useEffect(() => {
    document.title = titleOf(route);
  }, [route]);
  return (
    <ScopeProvider>
      <ConfigDraftProvider>
        <ToastProvider>
          <ScrollIndicator />
          <Shell route={route}>
            <ErrorBoundary resetKey={`${route.tab}/${route.id ?? ""}/${route.view ?? ""}`}>
              <Page route={route} />
            </ErrorBoundary>
          </Shell>
          <ErrorBoundary resetKey="arise-chat"><AriseChat route={route} /></ErrorBoundary>
        </ToastProvider>
      </ConfigDraftProvider>
    </ScopeProvider>
  );
}

export function App() {
  useEffect(startDismissals, []);
  return <SessionGate><AuthenticatedApp /></SessionGate>;
}
