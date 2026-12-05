import { reachable, type Measurement, type Roots } from "./measure";
import type { Inventory } from "./plugin";

export const app = "<tree>/packages/dashboard/src/App.tsx";
export const quests = "<tree>/packages/dashboard/src/pages/QuestsPage.tsx";
export const config = "<tree>/packages/dashboard/src/pages/ConfigPage.tsx";

export interface Candidate {
  file: string;
  id: string;
  renderedLength: number;
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function sourceTraces(inventory: Inventory, roots: Roots) {
  const byId = new Map(inventory.sources.map((source) => [source.id, source]));
  const routes = required(byId.get(app), `Missing ${app}`).imports.filter((id) => id.startsWith("<tree>/packages/dashboard/src/pages/"));
  if (!routes.includes(quests) || !routes.includes(config)) throw new Error("App is missing a baseline route import");
  const entry = [...roots.scripts, ...roots.modulepreloads].flatMap((root) => {
    const chunk = inventory.chunks.find(({ file }) => file === root);
    return chunk?.facade ? [chunk.facade] : [];
  });
  const trace = (seeds: string[], dynamic: boolean, separateRoutes = false) =>
    reachable(seeds, (id) => {
      const source = required(byId.get(id), `Missing source edges for ${id}`);
      const imports = dynamic ? [...source.imports, ...source.dynamicImports] : source.imports;
      return separateRoutes && id === app ? imports.filter((dependency) => !routes.includes(dependency)) : imports;
    });
  const startup = trace(entry, false, true);
  if (!startup.has(app)) throw new Error("HTML root facades do not reach App");
  const other = routes.filter((route) => route !== config && route !== quests);
  return {
    routes,
    startup: { static: startup, any: trace(entry, true, true) },
    quests: { static: trace([quests], false), any: trace([quests], true) },
    config: { static: trace([config], false), any: trace([config], true) },
    other: { static: trace(other, false), any: trace(other, true) },
  };
}

function chunkPaths(inventory: Inventory, initial: string[]) {
  const byFile = new Map(inventory.chunks.map((chunk) => [chunk.file, chunk]));
  const all = reachable(initial, (file) => {
    const chunk = byFile.get(file);
    return chunk === undefined ? [] : [...chunk.imports, ...chunk.dynamicImports];
  });
  const initialSet = new Set(initial);
  return new Map(inventory.chunks.map(({ file }) => [file, placement(file, initialSet, all)]));
}

function placement(file: string, initial: Set<string>, reachableWithDynamic: Set<string>): string {
  if (initial.has(file)) return "initial";
  return reachableWithDynamic.has(file) ? "dynamic-only" : "outside entry graph";
}

function reach(id: string, trace: { static: Set<string>; any: Set<string> }): string {
  if (trace.static.has(id)) return "static";
  return trace.any.has(id) ? "dynamic-only" : "none";
}

export function attribute(inventory: Inventory, measurement: Measurement) {
  const traces = sourceTraces(inventory, measurement.roots);
  const paths = chunkPaths(inventory, measurement.initial.files);
  const groups = new Map<
    string,
    { path: string; startup: string; quests: string; config: string; other: string; modules: number; length: number }
  >();
  const candidates: Candidate[] = [];
  for (const chunk of inventory.chunks) {
    const path = required(paths.get(chunk.file), `Missing chunk path for ${chunk.file}`);
    for (const [id, length] of chunk.modules) {
      const membership = {
        path,
        startup: reach(id, traces.startup),
        quests: reach(id, traces.quests),
        config: reach(id, traces.config),
        other: reach(id, traces.other),
      };
      const key = JSON.stringify(membership);
      const group = groups.get(key) ?? { ...membership, modules: 0, length: 0 };
      group.modules += 1;
      group.length += length;
      groups.set(key, group);
      const { startup, quests: quest, config: conf, other } = membership;
      if (length > 0 && path === "initial" && conf === "static" && startup === "none" && quest === "none" && other === "none") {
        candidates.push({ file: chunk.file, id, renderedLength: length });
      }
    }
  }
  return {
    routes: traces.routes,
    chunks: Object.fromEntries(paths),
    groups: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, "en")).map(([, group]) => group),
    candidates,
  };
}
