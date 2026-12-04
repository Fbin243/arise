import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { desktopE2eEnv } from "./desktop-e2e-env.ts";

const root = resolve(import.meta.dir, "..");

export async function e2eCommand(command: string[], options: { cwd: string; log: string; env?: Record<string, string> }): Promise<void> {
  const log = Bun.file(options.log).writer();
  const child = Bun.spawn(command, { cwd: options.cwd, env: { ...desktopE2eEnv(), ...options.env }, stdout: "pipe", stderr: "pipe" });
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) log.write(chunk);
  };
  await Promise.all([collect(child.stdout), collect(child.stderr)]);
  const code = await child.exited;
  await log.end();
  if (code !== 0) throw new Error(`${command.join(" ")} failed (${String(code)}); see ${options.log}`);
}

export function copyE2eSource(destination: string): void {
  const result = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root });
  if (result.exitCode !== 0) throw new Error("Cannot enumerate test sources");
  for (const name of result.stdout.toString().trim().split("\n")) {
    if (!name || name.startsWith(".arise/") || name.startsWith(".git/")) continue;
    const target = join(destination, name);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(root, name), target);
  }
  symlinkSync(join(root, "node_modules"), join(destination, "node_modules"));
  for (const name of readdirSync(join(root, "packages"))) {
    if (!existsSync(join(root, "packages", name, "node_modules"))) continue;
    cpSync(join(root, "packages", name, "node_modules"), join(destination, "packages", name, "node_modules"), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
}

function stamp(source: string, version: string): void {
  for (const path of ["package.json", ...readdirSync(join(source, "packages")).map((name) => `packages/${name}/package.json`)]) {
    const file = join(source, path);
    const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof pkg !== "object" || pkg === null) throw new Error("Invalid test package");
    writeFileSync(file, `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);
  }
  const cargo = join(source, "packages/desktop/src-tauri/Cargo.toml");
  writeFileSync(cargo, readFileSync(cargo, "utf8").replace(/^version = "[^"]+"/m, `version = "${version}"`));
  const config = join(source, "packages/desktop/src-tauri/tauri.conf.json");
  const parsed: unknown = JSON.parse(readFileSync(config, "utf8"));
  if (typeof parsed !== "object" || parsed === null) throw new Error("Invalid test shell configuration");
  writeFileSync(config, JSON.stringify({ ...parsed, version, identifier: "dev.arise.desktop.e2e" }));
}

export async function buildE2eApp(
  source: string,
  version: string,
  output: string,
): Promise<{ version: string; buildId: string; assetsHash: string; app: string }> {
  stamp(source, version);
  const log = join(output, `build-${version}.log`);
  await e2eCommand(["bun", "run", "build:binary", "--host"], { cwd: source, log });
  await e2eCommand(["bun", "run", "desktop:sidecar", "--host"], { cwd: source, log: `${log}.sidecar` });
  await e2eCommand(["bun", "run", "--filter", "@arise/desktop", "build:web"], { cwd: source, log: `${log}.web` });
  const cargo = join(source, "packages/desktop/src-tauri");
  const target = join(root, "packages/desktop/src-tauri/target");
  await e2eCommand(["cargo", "update", "--package", "arise-desktop", "--offline"], { cwd: cargo, log: `${log}.lock` });
  await e2eCommand(["cargo", "build", "--locked", "--features", "desktop-update-e2e"], {
    cwd: cargo,
    log: `${log}.native`,
    env: { CARGO_TARGET_DIR: target },
  });
  const app = join(output, version, "Arise.app");
  mkdirSync(join(app, "Contents/MacOS"), { recursive: true });
  cpSync(join(target, "debug/arise-desktop"), join(app, "Contents/MacOS/arise-desktop"));
  cpSync(join(source, "dist/arise-darwin-arm64"), join(app, "Contents/MacOS/arise"));
  writeFileSync(
    join(app, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>arise-desktop</string><key>CFBundleIdentifier</key><string>dev.arise.desktop.e2e</string><key>CFBundleName</key><string>Arise</string><key>CFBundleVersion</key><string>${version}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  for (const path of ["Contents/MacOS/arise", "Contents/MacOS/arise-desktop", ""]) {
    await e2eCommand(["/usr/bin/codesign", "--force", "--sign", "-", join(app, path)], {
      cwd: source,
      log: `${log}.seal-${path.replaceAll("/", "-")}`,
    });
  }
  const info: unknown = JSON.parse(readFileSync(join(source, "dist/build-info.json"), "utf8"));
  if (
    typeof info !== "object" ||
    info === null ||
    !("buildId" in info) ||
    typeof info.buildId !== "string" ||
    !("assetsHash" in info) ||
    typeof info.assetsHash !== "string"
  )
    throw new Error("Missing actual test sidecar identity");
  return { version, buildId: info.buildId, assetsHash: info.assetsHash, app };
}
