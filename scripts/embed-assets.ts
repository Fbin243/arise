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
  agentAssetsModule?: string;
  mcpModule?: string;
  mcpCommandModule?: string;
  useCliRunner?: boolean;
  workerModule?: string;
  recoveryModule?: string;
  startupProfileModule?: string;
}

function surfaceImports(input: EntryInput): string[] {
  const lines: string[] = [];
  if (input.agentAssetsModule !== undefined) {
    lines.push(`import { registerAgentSkillFiles } from ${JSON.stringify(input.agentAssetsModule)};`);
  }
  if (input.mcpModule !== undefined && input.mcpCommandModule !== undefined) {
    lines.push(`import { serveMcp } from ${JSON.stringify(input.mcpModule)};`);
    lines.push(`import { registerMcpRuntime } from ${JSON.stringify(input.mcpCommandModule)};`);
  }
  if (input.startupProfileModule !== undefined) {
    lines.push(`import { markStartup } from ${JSON.stringify(input.startupProfileModule)};`);
  }
  return lines;
}

function profile(input: EntryInput, phase: string): string[] {
  return input.startupProfileModule === undefined ? [] : [`markStartup(${JSON.stringify(phase)});`];
}

export function renderEntry(input: EntryInput): string {
  const names = Object.keys(input.files);
  const imports = names.map(
    (name, index) => `import file${String(index)} from ${JSON.stringify(input.files[name])} with { type: "file" };`,
  );
  const entries = names.map((name, index) => `  ${JSON.stringify(name)}: file${String(index)},`);
  return [
    ...(input.useCliRunner === true ? [] : [`import { runMain } from ${JSON.stringify(input.runnerModule)};`]),
    `import { registerEmbeddedAssets } from ${JSON.stringify(input.assetsModule)};`,
    ...surfaceImports(input),
    ...imports,
    "",
    ...profile(input, "compiled-entry"),
    "registerEmbeddedAssets({",
    `  hash: ${JSON.stringify(input.hash)},`,
    "  files: {",
    ...entries.map((line) => `  ${line}`),
    "  },",
    "});",
    ...(input.agentAssetsModule === undefined ? [] : [`registerAgentSkillFiles({${entries.join("\n")}});`]),
    ...(input.mcpModule === undefined || input.mcpCommandModule === undefined ? [] : ["registerMcpRuntime(serveMcp);"]),
    ...(input.workerModule === undefined
      ? []
      : [
          'if (process.argv[2] === "__arise-upgrade-worker") {',
          `  const { workerMain } = await import(${JSON.stringify(input.workerModule)});`,
          "  process.exit(await workerMain(process.argv.slice(3)));",
          "}",
        ]),
    ...(input.recoveryModule === undefined
      ? []
      : [
          'if (process.argv[2] === "__arise-upgrade-recover") {',
          `  const { recoveryMain } = await import(${JSON.stringify(input.recoveryModule)});`,
          "  process.exit(await recoveryMain(process.argv.slice(3)));",
          "}",
        ]),
    ...(input.useCliRunner === true
      ? [
          ...profile(input, "cli-import-start"),
          `const { runCli } = await import(${JSON.stringify(input.mainModule)});`,
          ...profile(input, "cli-import-end"),
          "await runCli();",
        ]
      : [`const { main } = await import(${JSON.stringify(input.mainModule)});`, "await runMain(main);"]),
    "",
  ].join("\n");
}
