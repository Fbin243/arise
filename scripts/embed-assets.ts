import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface AssetSource {
  prefix: string;
  dir: string;
}

export function assetSources(root: string): AssetSource[] {
  return [
    { prefix: "defaults", dir: join(root, "defaults") },
    { prefix: "builtins", dir: join(root, "packages/builtins/assets") },
    { prefix: "dashboard", dir: join(root, "packages/dashboard/dist") },
  ];
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))
    .sort();
}

export function collectAssets(sources: AssetSource[]): Record<string, string> {
  const files = sources.flatMap((source) =>
    walk(source.dir).map((file) => [`${source.prefix}/${relative(source.dir, file)}`, file] as const),
  );
  return Object.fromEntries(files.sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function assetsHash(files: Record<string, string>): string {
  const hash = createHash("sha256");
  for (const [name, file] of Object.entries(files)) {
    hash.update(name);
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

export interface EntryInput {
  files: Record<string, string>;
  hash: string;
  assetsModule: string;
  mainModule: string;
  runnerModule: string;
}

export function renderEntry(input: EntryInput): string {
  const names = Object.keys(input.files);
  const imports = names.map(
    (name, index) => `import file${String(index)} from ${JSON.stringify(input.files[name])} with { type: "file" };`,
  );
  const entries = names.map((name, index) => `  ${JSON.stringify(name)}: file${String(index)},`);
  return [
    `import { runMain } from ${JSON.stringify(input.runnerModule)};`,
    `import { registerEmbeddedAssets } from ${JSON.stringify(input.assetsModule)};`,
    ...imports,
    "",
    "registerEmbeddedAssets({",
    `  hash: ${JSON.stringify(input.hash)},`,
    "  files: {",
    ...entries.map((line) => `  ${line}`),
    "  },",
    "});",
    `const { main } = await import(${JSON.stringify(input.mainModule)});`,
    "await runMain(main);",
    "",
  ].join("\n");
}
