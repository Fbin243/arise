import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assetSources, assetsHash, collectAssets, renderEntry } from "./embed-assets.ts";
import { buildInfoJson, buildManifest } from "./upgrade-manifest.ts";

const repository = resolve(import.meta.dir, "..");

async function run(command: string[], root: string, cwd = repository, cacheDir?: string): Promise<void> {
  const child = Bun.spawn(command, {
    cwd,
    env: {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: join(root, "home"),
      TMPDIR: root,
      CI: "1",
      ...(cacheDir === undefined ? {} : { BUN_INSTALL_CACHE_DIR: cacheDir }),
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
  });
  const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (exit !== 0) throw new Error(`product fixture command failed (${String(exit)}): ${stdout}\n${stderr}`);
}

export async function buildSignedProductFixture(
  root: string,
  sourceRoot = repository,
  target?: { platform: "darwin" | "linux"; arch: "arm64" | "x64"; cacheDir?: string },
  { useCliRunner = false }: { useCliRunner?: boolean } = {},
) {
  mkdirSync(join(root, "home"), { mode: 0o700 });
  const dashboard = join(root, "dashboard");
  await run([process.execPath, "run", "vite", "build", "--outDir", dashboard], root, join(sourceRoot, "packages/dashboard"));
  const sources = assetSources(sourceRoot).map((source) => (source.prefix === "dashboard" ? { ...source, dir: dashboard } : source));
  const files = collectAssets(sources);
  const hash = assetsHash(files);
  const entry = join(root, "entry.ts");
  const supervisorModule = join(sourceRoot, "packages/sdk/src/process-supervisor.ts");
  writeFileSync(
    entry,
    renderEntry({
      files,
      hash,
      assetsModule: join(sourceRoot, "packages/server/src/boot/assets.ts"),
      mainModule: join(sourceRoot, "packages/cli/src/main.ts"),
      runnerModule: Bun.resolveSync("citty", join(sourceRoot, "packages/cli")),
      useCliRunner,
      workerModule: join(sourceRoot, "packages/server/src/upgrade/worker-main.ts"),
      recoveryModule: join(sourceRoot, "packages/server/src/upgrade/recovery-main.ts"),
      ...(existsSync(supervisorModule) ? { supervisorModule } : {}),
    }),
  );
  const version: unknown = JSON.parse(readFileSync(join(sourceRoot, "package.json"), "utf8")).version;
  if (typeof version !== "string") throw new Error("product version missing");
  const name = `arise-${version}-${target?.platform ?? process.platform}-${target?.arch ?? process.arch}`;
  const contents = join(root, "package", name);
  mkdirSync(contents, { recursive: true });
  const binary = join(contents, "arise");
  const flags = target === undefined ? [] : [`--target=bun-${target.platform}-${target.arch}`];
  await run([process.execPath, "build", "--compile", "--minify", ...flags, entry, "--outfile", binary], root, repository, target?.cacheDir);
  writeFileSync(join(contents, "build-info.json"), buildInfoJson(version, hash));
  const releases = join(root, "releases");
  mkdirSync(releases);
  const archive = join(releases, `${name}.tar.gz`);
  await run(["/usr/bin/tar", "-czf", archive, "-C", join(root, "package"), name], root);
  const manifest = buildManifest(releases, `v${version}`);
  const asset = manifest.assets[0];
  if (asset === undefined) throw new Error("product archive missing");
  const installation = join(root, "installation");
  mkdirSync(installation);
  const dest = join(installation, "arise");
  copyFileSync(binary, dest);
  return { root, binary, dest, archive, manifest, asset, version };
}
