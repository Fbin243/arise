import type { LoadedPack, PackSettings } from "../packs/discover.js";
import { readPackSettings } from "../packs/settings.js";
import type { ModuleView } from "./module-host.js";
import type { QuestService, RepoRuntime } from "./quest-service.js";

export interface BundledPackView {
  id: string;
  enabled: boolean;
  status: "active" | "disabled" | "invalid";
}

export type IntegrationView = ModuleView & {
  pack: BundledPackView | null;
  enabledBy: "module" | "pack";
  conflicts: string[];
  dependents: string[];
};

function statusOf(pack: LoadedPack): BundledPackView["status"] {
  if (pack.problems.length > 0) return "invalid";
  return pack.enabled ? "active" : "disabled";
}

function declared(modules: Record<string, Record<string, unknown>>, id: string): boolean | undefined {
  const value = modules[id]?.["enabled"];
  return typeof value === "boolean" ? value : undefined;
}

export function conflictsOf(id: string, packId: string, moduleEnabled: boolean | undefined, packEnabled: boolean | undefined): string[] {
  if (packEnabled === undefined) return [];
  const note = `packs.${packId}.enabled is deprecated; use modules.${id}.enabled`;
  if (moduleEnabled === undefined || moduleEnabled === packEnabled) return [note];
  const set = (value: boolean) => (value ? "true" : "false");
  return [`packs.${packId}.enabled=${set(packEnabled)} overrides modules.${id}.enabled=${set(moduleEnabled)}`, note];
}

export function dependentsOf(id: string, packs: readonly LoadedPack[]): string[] {
  return packs.filter((pack) => pack.tier !== "builtin" && pack.manifest.requires.integrations.includes(id)).map((pack) => pack.id);
}

export function integrationView(
  engine: QuestService,
  repo: RepoRuntime | undefined,
  base: ModuleView,
  settings: PackSettings = readPackSettings(engine.home, repo?.path ?? null).settings,
): IntegrationView {
  const packs = repo === undefined ? engine.config.basePacks : repo.packs;
  const config = repo === undefined ? engine.config.baseConfig : repo.config;
  const bundled = packs.find((pack) => pack.tier === "builtin" && pack.dir === base.dir);
  const packEnabled = bundled === undefined ? undefined : settings[bundled.id]?.enabled;
  const conflicts = bundled === undefined ? [] : conflictsOf(base.id, bundled.id, declared(config.modules, base.id), packEnabled);
  return {
    ...base,
    pack: bundled === undefined ? null : { id: bundled.id, enabled: bundled.enabled, status: statusOf(bundled) },
    enabledBy: packEnabled === undefined ? "module" : "pack",
    conflicts,
    dependents: dependentsOf(base.id, packs),
  };
}
