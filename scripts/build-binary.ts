import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { outfileFor, parseTargets } from "./binary-targets.ts";
import { assetSources, assetsHash, collectAssets, renderEntry } from "./embed-assets.ts";
import { buildInfoJson } from "./upgrade-manifest.ts";

const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");

function run(cmd: string[], cwd = root): void {
  const res = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if (res.exitCode !== 0) throw new Error(`${cmd.join(" ")} exited with ${String(res.exitCode)}`);
}

const targets = parseTargets(process.argv.slice(2));
run(["bun", "run", "build"]);
const files = collectAssets(assetSources(root));
const buildDir = join(dist, ".build");
rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });
const entry = join(buildDir, "entry.ts");
const rootVersion: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version =
  typeof rootVersion === "object" && rootVersion !== null && "version" in rootVersion && typeof rootVersion.version === "string"
    ? rootVersion.version
    : "";
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, "build-info.json"), buildInfoJson(version, assetsHash(files)));
writeFileSync(
  entry,
  renderEntry({
    files,
    hash: assetsHash(files),
    assetsModule: join(root, "packages/server/src/boot/assets.ts"),
    mainModule: join(root, "packages/cli/src/main.ts"),
    runnerModule: Bun.resolveSync("citty", join(root, "packages/cli")),
    agentAssetsModule: join(root, "packages/cli/src/bundle-assets.ts"),
    mcpModule: join(root, "packages/mcp/src/index.ts"),
    mcpCommandModule: join(root, "packages/cli/src/mcp-command.ts"),
    useCliRunner: true,
    workerModule: join(root, "packages/server/src/upgrade/worker-main.ts"),
    recoveryModule: join(root, "packages/server/src/upgrade/recovery-main.ts"),
    startupProfileModule: join(root, "packages/server/src/boot/startup-profile.ts"),
  }),
);
for (const target of targets) {
  const outfile = join(root, outfileFor(target));
  run(["bun", "build", "--compile", "--minify", "--sourcemap=none", `--target=${target}`, entry, "--outfile", outfile]);
  console.log(`built ${outfile}`);
}
rmSync(buildDir, { recursive: true, force: true });
