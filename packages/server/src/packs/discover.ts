import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Layer } from "@arise/core";
import { satisfies } from "semver";
import { z } from "zod";
import { type IntegrationStates, integrationIssues } from "./integration-check.js";
import { MANIFEST_FILE, type Manifest, PACK_ID, readManifest, resolveConfig } from "./manifest.js";
import { type PackScope, installedPacks } from "./store.js";
import { PackError, hashTree } from "./tree.js";

export const PackSettingSchema = z.strictObject({
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const PacksSettingsSchema = z.record(z.string().regex(PACK_ID), PackSettingSchema);

export type PackSetting = z.output<typeof PackSettingSchema>;
export type PackSettings = Record<string, PackSetting>;

export type PackTier = "builtin" | "user" | "project";

export interface LoadedPack {
  id: string;
  version: string;
  tier: PackTier;
  dir: string;
  origin: string;
  manifest: Manifest;
  enabled: boolean;
  config: Record<string, unknown>;
  problems: string[];
  loadProblems: string[];
  warnings: string[];
}

export interface DiscoverInput {
  home: string | null;
  projectDir: string | null;
  moduleLayers: readonly Layer[];
  settings: PackSettings;
  apiVersion: number;
  moduleStates?: ReadonlyMap<string, { enabled: boolean; problems: string[] }>;
  integrations?: IntegrationStates;
}

const TIER_ORDER: Record<PackTier, number> = { builtin: 0, user: 1, project: 2 };

export function tierRank(tier: PackTier): number {
  return TIER_ORDER[tier];
}

export function originText(id: string, version: string): string {
  return `pack:${id}@${version}`;
}

function integrity(dir: string, hash: string): string | null {
  try {
    const actual = hashTree(dir);
    return actual === hash ? null : `content hash ${actual} differs from the locked ${hash} (run arise pack verify)`;
  } catch (error) {
    return error instanceof PackError ? `${error.message} (run arise pack verify)` : String(error);
  }
}

function settle(
  pack: Omit<LoadedPack, "enabled" | "config" | "problems" | "loadProblems" | "warnings">,
  settings: PackSettings,
  apiVersion: number,
  extra: { load?: string[]; status?: string[] },
): LoadedPack {
  const setting = settings[pack.id];
  const resolved = resolveConfig(pack.manifest, setting?.config ?? {});
  const loadProblems = [...(extra.load ?? []), ...resolved.problems.map((problem) => `pack ${pack.id}: ${problem}`)];
  const problems = [...(extra.status ?? []), ...loadProblems];
  if (!satisfies(`${String(apiVersion)}.0.0`, pack.manifest.arise)) {
    problems.push(`pack ${pack.id}@${pack.version} needs arise ${pack.manifest.arise}, this daemon implements API ${String(apiVersion)}`);
  }
  return {
    ...pack,
    enabled: setting?.enabled !== false && problems.length === 0,
    config: resolved.value,
    problems,
    loadProblems,
    warnings: [],
  };
}

function builtinPacks(
  layers: readonly Layer[],
  settings: PackSettings,
  apiVersion: number,
  states: DiscoverInput["moduleStates"],
): LoadedPack[] {
  const out: LoadedPack[] = [];
  for (const layer of layers) {
    if (!existsSync(join(layer.dir, "arise-pack.yaml"))) continue;
    const read = readManifest(layer.dir);
    if (read.manifest === undefined) continue;
    const { manifest } = read;
    const state = states?.get(layer.dir);
    const effective =
      state?.enabled === false ? { ...settings, [manifest.id]: { enabled: false, config: settings[manifest.id]?.config ?? {} } } : settings;
    out.push(
      settle(
        {
          id: manifest.id,
          version: manifest.version,
          tier: "builtin",
          dir: layer.dir,
          origin: originText(manifest.id, manifest.version),
          manifest,
        },
        effective,
        apiVersion,
        { status: state?.problems ?? [] },
      ),
    );
  }
  return out;
}

function installed(scope: PackScope, input: DiscoverInput, manifestProblems: string[] | undefined): LoadedPack[] {
  const out: LoadedPack[] = [];
  for (const pack of installedPacks(scope)) {
    if (pack.manifest === undefined) {
      for (const problem of pack.problems) manifestProblems?.push(`${join(pack.dir, MANIFEST_FILE)}: ${problem}`);
      continue;
    }
    const tamper = pack.problems.length === 0 ? integrity(pack.dir, pack.entry.hash) : null;
    const problems = [...pack.problems, ...(tamper === null ? [] : [`pack ${pack.id}@${pack.version}: ${tamper}`])];
    out.push(
      settle(
        {
          id: pack.id,
          version: pack.version,
          tier: scope.kind,
          dir: pack.dir,
          origin: originText(pack.id, pack.version),
          manifest: pack.manifest,
        },
        input.settings,
        input.apiVersion,
        { load: problems },
      ),
    );
  }
  return out;
}

function checked(packs: LoadedPack[], states: IntegrationStates | undefined): LoadedPack[] {
  if (states === undefined) return packs;
  return packs.map((pack) => {
    const issues = integrationIssues(pack.id, pack.manifest.requires.integrations, states);
    if (issues.problems.length === 0 && issues.warnings.length === 0) return pack;
    const problems = [...pack.problems, ...issues.problems];
    return { ...pack, problems, warnings: issues.warnings, enabled: pack.enabled && issues.problems.length === 0 };
  });
}

export function discoverPacks(input: DiscoverInput, manifestProblems?: string[]): LoadedPack[] {
  const { settings, apiVersion } = input;
  const project =
    input.projectDir === null ? [] : installed({ kind: "project", root: join(input.projectDir, ".arise") }, input, manifestProblems);
  const projectIds = new Set(project.map((pack) => pack.id));
  const user =
    input.home === null
      ? []
      : installed({ kind: "user", root: input.home }, input, manifestProblems).filter((pack) => !projectIds.has(pack.id));
  const builtin = builtinPacks(input.moduleLayers, settings, apiVersion, input.moduleStates).filter(
    (pack) => !projectIds.has(pack.id) && !user.some((other) => other.id === pack.id),
  );
  return checked([...builtin, ...user, ...project], input.integrations);
}
