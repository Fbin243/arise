import { RegistryPage } from "../components/RegistryPage";
import { BotTestPanel, McpTestPanel, SkillTestPanel, ToolTestPanel, TriggerTestPanel, WatcherTestPanel } from "../components/TestPanels";
import { navigate, type Route } from "../router";
import { PipelineGraph, RunPipeline } from "./PipelinePanels";
import { botsConfig, mcpsConfig, pipelinesConfig, skillsConfig, toolsConfig, triggersConfig, watchersConfig } from "./registryConfigs";
import type { RegistryConfig } from "../components/RegistryPage";

const bots: RegistryConfig = { ...botsConfig, below: (e) => <BotTestPanel entry={e} /> };
const skills: RegistryConfig = { ...skillsConfig, below: (e) => <SkillTestPanel entry={e} /> };
const mcps: RegistryConfig = { ...mcpsConfig, below: (e) => <McpTestPanel entry={e} /> };
const tools: RegistryConfig = { ...toolsConfig, below: (e) => <ToolTestPanel entry={e} /> };
const watchers: RegistryConfig = { ...watchersConfig, below: (e) => <WatcherTestPanel entry={e} /> };
const triggers: RegistryConfig = { ...triggersConfig, below: (e) => <TriggerTestPanel entry={e} /> };
const pipelines: RegistryConfig = {
  ...pipelinesConfig,
  above: (e) => <PipelineGraph entry={e} />,
  below: (e) => <RunPipeline entry={e} />,
};

export function PipelinesPage({ route }: { route: Route }) {
  return <RegistryPage config={pipelines} selected={route.id} />;
}

export function BotsPage({ route }: { route: Route }) {
  return <RegistryPage config={bots} selected={route.id} />;
}

export function SkillsPage({ route }: { route: Route }) {
  return <RegistryPage config={skills} selected={route.id} />;
}

export function McpPage({ route }: { route: Route }) {
  return <RegistryPage config={mcps} selected={route.id} />;
}

export function ToolsPage({ route }: { route: Route }) {
  return <RegistryPage config={tools} selected={route.id} />;
}

export function WatchersPage({ route }: { route: Route }) {
  const isTriggers = route.tab === "triggers";
  const tabClass = (on: boolean) => `cursor-pointer rounded-md px-3 py-1 text-md ${on ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`;
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Watchers and triggers" className="inline-flex w-fit gap-1 rounded-lg border border-line bg-panel p-1">
        <button type="button" role="tab" aria-selected={!isTriggers} className={tabClass(!isTriggers)} onClick={() => navigate("watchers")}>
          Watchers
        </button>
        <button type="button" role="tab" aria-selected={isTriggers} className={tabClass(isTriggers)} onClick={() => navigate("triggers")}>
          Triggers
        </button>
      </div>
      <RegistryPage key={route.tab} config={isTriggers ? triggers : watchers} selected={route.id} />
    </div>
  );
}
