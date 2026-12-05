import { writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";

interface Edges {
  imports: string[];
  dynamicImports: string[];
}

interface OutputChunk extends Edges {
  type: "chunk";
  fileName: string;
  facadeModuleId: string | null;
  modules: Record<string, { renderedLength: number }>;
}

interface ModuleInfo {
  importedIds: string[];
  dynamicallyImportedIds: string[];
}

interface GraphContext {
  getModuleIds(): Iterable<string>;
  getModuleInfo(id: string): ModuleInfo | null;
}

interface Config {
  root: string;
  mode: string;
  base: string;
  build: {
    target: string | string[] | false;
    minify: string | boolean;
    cssMinify: string | boolean;
    cssCodeSplit: boolean;
    sourcemap: string | boolean;
    modulePreload: unknown;
    outDir: string;
  };
}

export interface Chunk extends Edges {
  file: string;
  facade: string | null;
  modules: [id: string, renderedLength: number][];
}

export interface Source extends Edges {
  id: string;
}

export interface Inventory {
  settings: ReturnType<typeof buildSettings>;
  chunks: Chunk[];
  sources: Source[];
}

function buildSettings({ base, build, mode }: Config) {
  const { target, minify, cssMinify, cssCodeSplit, sourcemap, modulePreload, outDir } = build;
  return { mode, base, target, minify, cssMinify, cssCodeSplit, sourcemap, modulePreload, outDir };
}

export function normalizeModule(id: string, tree: string): string {
  return id.replaceAll(`${tree}${sep}`, "<tree>/");
}

function sourceGraph(context: GraphContext, normalize: (id: string) => string): Source[] {
  return Array.from(context.getModuleIds())
    .sort()
    .map((id) => {
      const info = context.getModuleInfo(id);
      if (info === null) throw new Error(`Missing source edges for ${normalize(id)}`);
      return {
        id: normalize(id),
        imports: info.importedIds.map(normalize).sort(),
        dynamicImports: info.dynamicallyImportedIds.map(normalize).sort(),
      };
    });
}

function compareIds([left]: [string, unknown], [right]: [string, unknown]): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function describeChunk(chunk: OutputChunk, normalize: (id: string) => string): Chunk {
  return {
    file: chunk.fileName,
    facade: chunk.facadeModuleId === null ? null : normalize(chunk.facadeModuleId),
    imports: [...chunk.imports].sort(),
    dynamicImports: [...chunk.dynamicImports].sort(),
    modules: Object.entries(chunk.modules)
      .sort(compareIds)
      .map(([id, module]) => [normalize(id), module.renderedLength]),
  };
}

export function dashboardInventory() {
  let config: Config;
  return {
    name: "dashboard-baseline-inventory",
    apply: "build",
    config: () => ({ build: { manifest: true } }),
    configResolved(resolved: Config) {
      config = resolved;
    },
    generateBundle(this: GraphContext, _options: unknown, bundle: Record<string, OutputChunk | { type: "asset" }>) {
      const tree = resolve(config.root, "../..");
      const normalize = (id: string) => normalizeModule(id, tree);
      const inventory: Inventory = {
        settings: buildSettings(config),
        chunks: Object.entries(bundle)
          .sort(compareIds)
          .flatMap(([, output]) => (output.type === "chunk" ? [describeChunk(output, normalize)] : [])),
        sources: sourceGraph(this, normalize).sort((a, b) => a.id.localeCompare(b.id, "en")),
      };
      writeFileSync(resolve(tree, "dashboard-inventory.json"), JSON.stringify(inventory));
    },
  };
}
