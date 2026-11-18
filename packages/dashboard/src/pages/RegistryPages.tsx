import { RankBadge } from "../components/Badge";
import { RegistryPage } from "../components/RegistryPage";
import { asString } from "../json";
import { BotTestPanel, McpTestPanel, SkillTestPanel, ToolTestPanel } from "../components/TestPanels";
import type { Route } from "../router";
import { PipelineGraph, RunPipeline } from "./PipelinePanels";
import { botsConfig, mcpsConfig, pipelinesConfig, skillsConfig, toolsConfig } from "./registryConfigs";
import type { RegistryConfig } from "../components/RegistryPage";

const bots: RegistryConfig = {
  ...botsConfig,
  mark: (e) => <RankBadge model={asString(e.value.model)} />,
  below: (e) => <BotTestPanel entry={e} />,
};
const skills: RegistryConfig = { ...skillsConfig, below: (e) => <SkillTestPanel entry={e} /> };
const mcps: RegistryConfig = { ...mcpsConfig, below: (e) => <McpTestPanel entry={e} /> };
const tools: RegistryConfig = { ...toolsConfig, below: (e) => <ToolTestPanel entry={e} /> };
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
