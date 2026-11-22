import {
  type Agent,
  type ConfigProblem,
  type Entry,
  type Layer,
  type Registries,
  type Registry,
  type RegistryKind,
  type RegistryValues,
  loadRegistriesUnchecked,
  standardLayers,
} from "@arise/core";
import { sep } from "node:path";
import { type DiscoverInput, type LoadedPack, discoverPacks, tierRank } from "./discover.js";
import { AliasRegistry, type PackEntry } from "./registry.js";

export interface LayerInput extends Omit<DiscoverInput, "moduleLayers"> {
  defaultsDir: string;
  moduleLayers: readonly Layer[];
  extraLayers?: readonly Layer[];
}

export interface Ambiguity {
  kind: string;
  short: string;
  ids: string[];
}

export interface Layered {
  registries: Registries;
  problems: string[];
  diagnostics: ConfigProblem[];
  deprecations: string[];
  packs: LoadedPack[];
  plainLayers: Layer[];
  ambiguous: Ambiguity[];
}

interface Part<T> {
  pack: LoadedPack;
  registry: Registry<T>;
}

interface Folded<T> {
  registry: Registry<T>;
  ambiguous: Ambiguity[];
}

export function shortOf(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

function aliasWinners(
  kind: string,
  wanted: Map<string, PackEntryRef[]>,
  taken: (short: string) => boolean,
): { aliases: Map<string, string>; ambiguous: Ambiguity[] } {
  const aliases = new Map<string, string>();
  const ambiguous: Ambiguity[] = [];
  for (const [short, refs] of wanted) {
    if (taken(short)) continue;
    const top = Math.max(...refs.map((ref) => tierRank(ref.tier)));
    const best = refs.filter((ref) => tierRank(ref.tier) === top);
    const [only] = best;
    if (best.length === 1 && only !== undefined) aliases.set(short, only.full);
    else ambiguous.push({ kind, short, ids: best.map((ref) => ref.full).sort() });
  }
  return { aliases, ambiguous };
}

interface PackEntryRef {
  full: string;
  tier: LoadedPack["tier"];
}

export function tagBuiltin<T extends { id: string }>(
  base: Registry<T>,
  packs: readonly LoadedPack[],
  decorate: (value: T, alias: string) => T = (value) => value,
): { registry: Registry<T>; aliases: Map<string, string> } {
  const aliases = new Map<string, string>();
  const entries: Array<[string, Entry<T>]> = [];
  for (const [key, entry] of base) {
    const pack = packs.find((candidate) => entry.path.startsWith(`${candidate.dir}${sep}`));
    if (pack === undefined) {
      entries.push([key, entry]);
      continue;
    }
    const full = `${pack.id}:${entry.id}`;
    aliases.set(full, key);
    const tagged: PackEntry<T> = { ...entry, value: decorate(entry.value, full), origin: pack.origin, pack: pack.id, short: entry.id };
    entries.push([key, tagged]);
  }
  return { registry: new Map(entries), aliases };
}

interface FoldInput<T> {
  kind: string;
  base: Registry<T>;
  parts: readonly Part<T>[];
  decorate?: (value: T, alias: string | undefined) => T;
  inherited?: ReadonlyMap<string, string>;
}

function contributed<T extends { id: string }>(input: FoldInput<T>, aliases: Map<string, string>): Array<[string, Entry<T>]> {
  const entries: Array<[string, Entry<T>]> = [];
  const decorate = input.decorate ?? ((value: T) => value);
  for (const { pack, registry } of input.parts) {
    for (const entry of registry.values()) {
      const full = `${pack.id}:${entry.id}`;
      const override = input.base.get(entry.id);
      if (override !== undefined && override.source !== "builtin") {
        aliases.set(full, entry.id);
        continue;
      }
      const value = decorate({ ...entry.value, id: full }, aliases.get(entry.id) === full ? entry.id : undefined);
      const tagged: PackEntry<T> = { ...entry, id: full, source: pack.tier, value, origin: pack.origin, pack: pack.id, short: entry.id };
      entries.push([full, tagged]);
    }
  }
  return entries;
}

export function fold<T extends { id: string }>(input: FoldInput<T>): Folded<T> {
  const { kind, base, parts } = input;
  const inherited = input.inherited ?? new Map<string, string>();
  const wanted = new Map<string, PackEntryRef[]>();
  for (const { pack, registry } of parts) {
    for (const entry of registry.values()) {
      const short = entry.id;
      wanted.set(short, [...(wanted.get(short) ?? []), { full: `${pack.id}:${short}`, tier: pack.tier }]);
    }
  }
  const { aliases, ambiguous } = aliasWinners(kind, wanted, (short) => {
    const entry = base.get(short);
    return entry !== undefined && entry.source !== "builtin";
  });
  const entries = contributed(input, aliases);
  const plain = [...base].filter(([id, entry]) => entry.source !== "builtin" || !aliases.has(id));
  for (const [full, short] of inherited) {
    const entry = base.get(short);
    if (aliases.has(short) && entry !== undefined) plain.push([full, { ...entry, id: full, value: { ...entry.value, id: full } }]);
  }
  return { registry: new AliasRegistry<T>([...plain, ...entries], new Map([...inherited, ...aliases])), ambiguous };
}

function addAlias(value: Agent, alias: string | undefined): Agent {
  return alias === undefined || value.aliases.includes(alias) ? value : { ...value, aliases: [...value.aliases, alias] };
}

type PerPack = Map<string, { registries: Registries }>;

function part<K extends RegistryKind>(kind: K, packs: readonly LoadedPack[], per: PerPack): Array<Part<RegistryValues[K]>> {
  return packs.flatMap((pack) => {
    const found = per.get(pack.id);
    return found === undefined ? [] : [{ pack, registry: found.registries[kind] }];
  });
}

interface CombineContext {
  registries: Registries;
  builtin: readonly LoadedPack[];
  active: readonly LoadedPack[];
  per: PerPack;
}

function combine<K extends RegistryKind>(
  ctx: CombineContext,
  kind: K,
  label: string,
  decorate?: (value: RegistryValues[K], alias: string | undefined) => RegistryValues[K],
): Folded<RegistryValues[K]> {
  const tagged = tagBuiltin(ctx.registries[kind], ctx.builtin, decorate);
  return fold({
    kind: label,
    base: tagged.registry,
    parts: part(kind, ctx.active, ctx.per),
    inherited: tagged.aliases,
    ...(decorate === undefined ? {} : { decorate }),
  });
}

export function loadLayered(input: LayerInput): Layered {
  const packs = discoverPacks(input);
  const active = packs.filter((pack) => pack.enabled && pack.tier !== "builtin");
  const builtin = packs.filter((pack) => pack.tier === "builtin");
  const plainLayers = [
    ...standardLayers(
      input.home,
      input.projectDir,
      input.defaultsDir,
      input.moduleLayers.filter((layer) => {
        const pack = builtin.find((candidate) => candidate.dir === layer.dir);
        return pack === undefined || pack.enabled;
      }),
    ),
    ...(input.extraLayers ?? []),
  ];
  const base = loadRegistriesUnchecked(plainLayers);
  const problems = [...base.problems, ...packs.flatMap((pack) => pack.problems)];
  const diagnostics = [...base.diagnostics];
  const deprecations = [...base.deprecations];
  const per: PerPack = new Map();
  for (const pack of active) {
    const layer: Layer = { dir: pack.dir, source: pack.tier, version: 2 };
    const loaded = loadRegistriesUnchecked([layer]);
    per.set(pack.id, { registries: loaded.registries });
    problems.push(...loaded.problems);
    diagnostics.push(...loaded.diagnostics);
    deprecations.push(...loaded.deprecations);
  }
  const ctx: CombineContext = { registries: base.registries, builtin, active, per };
  const folded = {
    agents: combine(ctx, "agents", "agent", addAlias),
    skills: combine(ctx, "skills", "skill"),
    tools: combine(ctx, "tools", "tool"),
    mcps: combine(ctx, "mcps", "mcp"),
    pipelines: combine(ctx, "pipelines", "pipeline"),
    cron: combine(ctx, "cron", "cron"),
    webhooks: combine(ctx, "webhooks", "webhook"),
    notifiers: combine(ctx, "notifiers", "notifier"),
    channels: combine(ctx, "channels", "channel"),
    runtimes: combine(ctx, "runtimes", "runtime"),
    triggers: combine(ctx, "triggers", "trigger"),
    watchers: combine(ctx, "watchers", "watcher"),
  };
  const registries: Registries = {
    agents: folded.agents.registry,
    skills: folded.skills.registry,
    tools: folded.tools.registry,
    mcps: folded.mcps.registry,
    pipelines: folded.pipelines.registry,
    cron: folded.cron.registry,
    webhooks: folded.webhooks.registry,
    notifiers: folded.notifiers.registry,
    channels: folded.channels.registry,
    runtimes: folded.runtimes.registry,
    triggers: folded.triggers.registry,
    watchers: folded.watchers.registry,
  };
  const ambiguous = Object.values(folded).flatMap((f) => f.ambiguous);
  return { registries, problems, diagnostics, deprecations, packs, plainLayers, ambiguous };
}
