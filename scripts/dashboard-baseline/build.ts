import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, release, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { manifestEdges, manifestPath, type Manifest, type Measurement, measure } from "./measure";
import type { Inventory } from "./plugin";

export const pin = "bf658136dc49ae8045a6131fb2aab790af84b64b";
const bunVersion = "1.4.4";
const repo = resolve(import.meta.dir, "../..");
const install = ["bun", "install", "--frozen-lockfile", "--offline"];
const build = ["bun", "run", "build"];

export const counting = {
  initial:
    "Local external executable scripts and modulepreload links from dist/index.html, plus the transitive manifest static imports by emitted filename; deduplicated. No dynamic imports or implicit CSS.",
  dist: "Every regular file recursively under dist except .vite/manifest.json. index.html includes the inline theme bootstrap, which is not a separate JavaScript file.",
  sizes: "Raw file bytes and sum of independent gzip streams (Bun node:zlib gzipSync, level 9), not network transfer or per-module gzip.",
};

export interface Run {
  metadata: {
    commit: string;
    lockfileSha256: string;
    platform: string;
    bun: string;
    node: string;
    vite: string;
    commands: string[];
    environment: Record<string, string>;
    counting: typeof counting;
  };
  measurement: Measurement;
  inventory: Inventory;
  manifest: Manifest;
}

function command(args: string[], cwd: string, env?: Record<string, string>): Buffer {
  process.stderr.write(`$ ${args.join(" ")}\n`);
  const result = Bun.spawnSync(args, { cwd, stderr: "pipe", ...(env === undefined ? {} : { env }) });
  process.stderr.write(result.stdout);
  process.stderr.write(result.stderr);
  process.stderr.write(`exit: ${result.exitCode}\n`);
  if (!result.success) {
    const detail = args === install ? " (requires a complete local Bun install cache; no network fallback)" : "";
    throw new Error(`${args.join(" ")} failed with exit ${result.exitCode}${detail}`);
  }
  return result.stdout;
}

function environment(tree: string, node: string): Record<string, string> {
  const home = join(tree, "home");
  mkdirSync(home);
  return {
    PATH: `${dirname(process.execPath)}:${dirname(node)}:/usr/bin:/bin`,
    HOME: home,
    BUN_INSTALL_CACHE_DIR: resolve(Bun.env["BUN_INSTALL_CACHE_DIR"] ?? join(homedir(), ".bun/install/cache")),
    NODE_ENV: "production",
    TZ: "UTC",
    LANG: "C",
    LC_ALL: "C",
  };
}

function exportTree(temporary: string): string {
  const archive = join(temporary, "pin.tar");
  const tree = join(temporary, "tree");
  mkdirSync(tree);
  command(["git", "archive", "--format=tar", "-o", archive, pin], repo);
  command(["tar", "-xf", archive], tree);
  return tree;
}

function instrument(dashboard: string): void {
  const path = join(dashboard, "vite.config.ts");
  const original = readFileSync(path, "utf8");
  const marker = "desktopStartup()]";
  if (original.split(marker).length !== 2) throw new Error("Pinned Vite plugin list no longer matches the diagnostic insertion point");
  cpSync(join(import.meta.dir, "plugin.ts"), join(dashboard, "dashboard-inventory.ts"));
  writeFileSync(
    path,
    `import { dashboardInventory } from "./dashboard-inventory.ts";\n${original.replace(marker, "desktopStartup(), dashboardInventory()]")}`,
  );
}

async function buildTree(temporary: string, node: string): Promise<Run> {
  const tree = exportTree(temporary);
  const dashboard = join(tree, "packages/dashboard");
  const env = environment(temporary, node);
  const lockfileSha256 = createHash("sha256")
    .update(readFileSync(join(tree, "bun.lock")))
    .digest("hex");
  const { packageManager } = await Bun.file(join(tree, "package.json")).json();
  if (packageManager !== `bun@${bunVersion}`) throw new Error(`Unexpected Bun version at ${pin}: ${packageManager}`);
  command(install, tree, env);
  instrument(dashboard);
  command(build, dashboard, env);
  const dist = join(dashboard, "dist");
  const manifest: Manifest = await Bun.file(join(dist, manifestPath)).json();
  const inventory: Inventory = await Bun.file(join(tree, "dashboard-inventory.json")).json();
  const { version: vite } = await Bun.file(join(dashboard, "node_modules/vite/package.json")).json();
  manifestEdges(manifest, inventory);
  return {
    metadata: {
      commit: pin,
      lockfileSha256,
      platform: `${process.platform} ${process.arch} ${release()}`,
      bun: Bun.version,
      node: command([node, "--version"], dashboard, env).toString().trim(),
      vite,
      commands: [install.join(" "), `${build.join(" ")} (packages/dashboard: tsc -p tsconfig.json && vite build)`],
      environment: { ...env, PATH: "<bun-bin>:<node-bin>:/usr/bin:/bin", HOME: "<temporary>/home", BUN_INSTALL_CACHE_DIR: "<local-cache>" },
      counting,
    },
    measurement: await measure(dist, manifest),
    inventory,
    manifest,
  };
}

export async function cleanBuild(): Promise<Run> {
  if (Bun.version !== bunVersion) throw new Error(`Bun ${bunVersion} required; running ${Bun.version}`);
  const node = Bun.which("node");
  if (node === null) throw new Error("Node must be on PATH for the pinned Vite build");
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), "arise-dashboard-baseline-"));
  try {
    return await buildTree(temporary, realpathSync(node));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
