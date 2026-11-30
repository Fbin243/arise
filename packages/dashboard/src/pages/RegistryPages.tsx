import { RankBadge } from "../components/Badge";
import { LegacyTools } from "../components/LegacyTools";
import type { Facet } from "../components/RegistryList";
import { RegistryPage } from "../components/RegistryPage";
import { rankOf } from "../rank";
import { asString } from "../json";
import { AgentTestPanel, McpTestPanel, SkillTestPanel, ToolTestPanel } from "../components/TestPanels";
import type { Route } from "../router";
import { PipelineGraph, RunPipeline } from "./PipelinePanels";
import { agentsConfig, mcpsConfig, pipelinesConfig, skillsConfig, toolsConfig } from "./registry-configs";
import type { RegistryConfig } from "../components/RegistryPage";

const rankFacet: Facet = {
  label: "Rank",
  values: ["S", "A", "B", "C", "?"],
  names: { S: "S", A: "A", B: "B", C: "C", "?": "Unrated" },
  of: (e) => rankOf(asString(e.value["model"])) ?? "?",
};

const agents: RegistryConfig = {
  ...agentsConfig,
  mark: (e) => <RankBadge model={asString(e.value["model"])} />,
  facet: rankFacet,
  below: (e) => (
    <>
      <AgentTestPanel entry={e} />
      <LegacyTools entry={e} />
    </>
  ),
};
const skills: RegistryConfig = { ...skillsConfig, below: (e) => <SkillTestPanel entry={e} /> };
const mcps: RegistryConfig = { ...mcpsConfig, below: (e) => <McpTestPanel entry={e} /> };
const tools: RegistryConfig = { ...toolsConfig, below: (e) => <ToolTestPanel entry={e} /> };
const pipelines: RegistryConfig = {
  ...pipelinesConfig,
  above: (e, ctx) => <PipelineGraph entry={e} onReveal={ctx.revealStep} />,
  below: (e) => <RunPipeline entry={e} />,
};

export function PipelinesPage({ route }: { route: Route }) {
  return <RegistryPage config={pipelines} selected={route.id} />;
}

export function AgentsPage({ route }: { route: Route }) {
  return <RegistryPage config={agents} selected={route.id} />;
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
