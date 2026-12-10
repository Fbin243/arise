import { AgentAvatar } from "../components/AgentAvatar";
import { LegacyTools } from "../components/LegacyTools";
import { RegistryPage } from "../components/RegistryPage";
import { storedAvatar } from "../agent-avatar";
import { AgentTestPanel, McpTestPanel, ToolTestPanel } from "../components/TestPanels";
import type { Route } from "../router";
import { useScope } from "../scope";
import { PipelineGraph, RunPipeline } from "./PipelinePanels";
import { agentsConfig, mcpsConfig, pipelinesConfig, skillsConfig, toolsConfig } from "./registry-configs";
import type { RegistryConfig } from "../components/RegistryPage";

const agents: RegistryConfig = {
  ...agentsConfig,
  mark: (e) => <AgentAvatar id={e.id} avatar={storedAvatar(e.value["avatar"])} size={28} />,
  below: (e) => (
    <>
      <AgentTestPanel entry={e} />
      <LegacyTools entry={e} />
    </>
  ),
};
const mcps: RegistryConfig = { ...mcpsConfig, below: (e) => <McpTestPanel entry={e} /> };
const tools: RegistryConfig = { ...toolsConfig, below: (e) => <ToolTestPanel entry={e} /> };
const pipelines: RegistryConfig = {
  ...pipelinesConfig,
  above: (e, yaml) => <PipelineGraph entry={e} yaml={yaml} />,
  below: (e) => <RunPipeline entry={e} />,
};

export function PipelinesPage({ route }: { route: Route }) {
  const { scope } = useScope();
  const blurb = scope.repo === null
    ? "Showing shared pipelines. Choose a project in the Project picker to see its pipelines."
    : undefined;
  return <RegistryPage config={pipelines} selected={route.id} blurb={blurb} />;
}

export function AgentsPage({ route }: { route: Route }) {
  return <RegistryPage config={agents} selected={route.id} />;
}

export function SkillsPage({ route }: { route: Route }) {
  return <RegistryPage config={skillsConfig} selected={route.id} />;
}

export function McpPage({ route }: { route: Route }) {
  return <RegistryPage config={mcps} selected={route.id} />;
}

export function ToolsPage({ route }: { route: Route }) {
  return <RegistryPage config={tools} selected={route.id} />;
}
