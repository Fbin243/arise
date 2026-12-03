import {
  type AgentOverride,
  type ConfigProblem,
  type ModuleSet,
  type Registries,
  applyAgentOverrides,
  validateRegistries,
} from "@arise/core";
import { registryWarnings } from "../app/registry-warnings.js";
import { PackActions, loadContributions } from "./actions.js";
import type { LoadedPack } from "./discover.js";
import { type Ambiguity, type LayerInput, loadLayered } from "./layered.js";
import { aliasesOf, originOf } from "./registry.js";
import { readPackSettings } from "./settings.js";

export interface ResolveInput extends Omit<LayerInput, "settings"> {
  set: ModuleSet;
  agentOverrides: Record<string, AgentOverride>;
  model?: string | undefined;
  settings?: LayerInput["settings"];
  eventProblems?: string[];
}

export interface Resolved {
  registries: Registries;
  diagnostics: ConfigProblem[];
  semantic: string[];
  actions: PackActions;
  problems: string[];
  warnings: string[];
  packs: LoadedPack[];
  ambiguous: Ambiguity[];
  loadProblems: string[];
}

function withHints(problems: string[], ambiguous: readonly Ambiguity[]): string[] {
  return problems.map((problem) => {
    const hit = ambiguous.find((a) => problem.includes(`"${a.short}"`) && /unknown|not found/i.test(problem));
    return hit === undefined ? problem : `${problem} (${hit.short} is ambiguous between ${hit.ids.join(", ")}; use a full id)`;
  });
}

function restoreOrigins(merged: Registries["agents"], original: Registries["agents"]): Registries["agents"] {
  for (const [id, entry] of original) {
    const origin = originOf(entry);
    const next = merged.get(id);
    if (origin !== undefined && next !== undefined && originOf(next) === undefined) merged.set(id, { ...next, ...origin });
  }
  for (const [alias, id] of aliasesOf(original)) {
    const entry = merged.get(id);
    if (entry !== undefined && !entry.value.aliases.includes(alias)) {
      merged.set(id, { ...entry, value: { ...entry.value, aliases: [...entry.value.aliases, alias] } });
    }
  }
  return merged;
}

export function resolveRegistries(input: ResolveInput): Resolved {
  const read = input.settings === undefined ? readPackSettings(input.home, input.projectDir) : { settings: input.settings, problems: [] };
  const layered = loadLayered({ ...input, settings: read.settings });
  const contributions = loadContributions(layered.packs, input.eventProblems);
  const actions = new PackActions(input.set, layered.plainLayers, contributions, input.eventProblems);
  const agents = restoreOrigins(
    applyAgentOverrides(layered.registries.agents, input.agentOverrides, input.model),
    layered.registries.agents,
  );
  const registries: Registries = { ...layered.registries, agents };
  const ambiguous = [...layered.ambiguous, ...actions.ambiguous];
  const loadProblems = [...read.problems, ...layered.loadProblems, ...contributions.problems, ...new Set(input.eventProblems)];
  const semantic = withHints(validateRegistries(registries, actions.sets()), ambiguous);
  return {
    registries,
    diagnostics: layered.diagnostics,
    semantic,
    actions,
    problems: [...read.problems, ...layered.problems, ...actions.problems, ...new Set(input.eventProblems), ...semantic],
    warnings: registryWarnings(registries),
    packs: layered.packs,
    ambiguous,
    loadProblems,
  };
}
