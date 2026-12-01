import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { buildManifest } from "./local-linux-policy.ts";
import { readBudgets } from "./binary-metrics.ts";
import { packageRuntime } from "./runtime-release.ts";

export function containerSteps(mode: string): string[][] {
  const steps = [
    ["bun", "install", "--frozen-lockfile"],
    ["bun", "run", "build:binary", "--target=linux-x64", "--target=linux-arm64"],
    ["bun", "run", "desktop:sidecar", "--target=linux-x64"],
    [
      "bun",
      "run",
      "--filter",
      "@arise/desktop",
      "tauri",
      "build",
      "--target",
      "x86_64-unknown-linux-gnu",
      "--bundles",
      "appimage,deb",
      "--",
      "--locked",
    ],
  ];
  if (mode === "native") steps.splice(2, 0, smokeCommand("dist/arise-linux-x64", 60));
  return steps;
}

function smokeCommand(binary: string, idle: number): string[] {
  return ["bun", "run", "binary:smoke", "--no-build", `--binary=${binary}`, `--idle=${String(idle)}`];
}

function run(args: string[], cwd: string): void {
  const result = Bun.spawnSync(args, { cwd, stdout: "inherit", stderr: "inherit", timeout: 2_400_000 });
  if (result.exitCode !== 0) throw new Error(`${args[0]} failed with ${String(result.exitCode)}`);
}

function versionAt(root: string): string {
  const info: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (typeof info !== "object" || info === null || !("version" in info) || typeof info.version !== "string") {
    throw new Error("missing package version");
  }
  if (!("packageManager" in info) || info.packageManager !== "bun@1.4.4") throw new Error("Dockerfile must match packageManager");
  return info.version;
}

function bundleFiles(root: string): string[] {
  const directory = join(root, "packages/desktop/src-tauri/target/x86_64-unknown-linux-gnu/release/bundle");
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".deb") || name.endsWith(".AppImage"))
    .map((name) => join(directory, name));
}

export function requireBundles(files: string[]): { deb: string; appimage: string } {
  const debs = files.filter((file) => file.endsWith(".deb"));
  const images = files.filter((file) => file.endsWith(".AppImage"));
  const deb = debs[0];
  const appimage = images[0];
  if (debs.length !== 1 || images.length !== 1 || deb === undefined || appimage === undefined)
    throw new Error("expected exactly one deb and AppImage");
  return { deb, appimage };
}

export function packageCli(root: string, version: string, output = "/output"): void {
  const budget = readBudgets(readFileSync(join(root, "scripts/perf-budget.json"), "utf8")).binaryMb * 1024 * 1024;
  for (const target of ["linux-x64", "linux-arm64"]) {
    const binary = join(root, `dist/arise-${target}`);
    if (statSync(binary).size > budget) throw new Error(`${target} exceeds existing binary size budget`);
    const stem = `arise-${version}-${target}`;
    const directory = join(root, "pkg", stem);
    mkdirSync(directory, { recursive: true });
    copyFileSync(binary, join(directory, "arise"));
    for (const file of ["LICENSE", "NOTICE", "README.md"]) copyFileSync(join(root, file), join(directory, file));
    packageRuntime(directory);
    run(["tar", "-czf", join(output, `${stem}.tar.gz`), "-C", join(root, "pkg"), stem], root);
  }
}

export function validationSteps(mode: string, version: string, bundles: { deb: string; appimage: string }): string[][] {
  const steps = [
    ["bun", "scripts/debian-version.ts", version, bundles.deb],
    ["bun", "scripts/size-budget.ts", "150", bundles.deb, bundles.appimage],
    ["dpkg-deb", "-x", bundles.deb, "/tmp/extracted-deb"],
    [bundles.appimage, "--appimage-extract"],
  ];
  if (mode === "native") {
    for (const binary of ["/tmp/extracted-deb/usr/bin/arise", "/tmp/work/squashfs-root/usr/bin/arise"]) {
      steps.push([binary, "version"], smokeCommand(binary, 5));
    }
  }
  return steps;
}

function checksums(files: string[]): string {
  return files
    .sort()
    .map((file) => `${new Bun.CryptoHasher("sha256").update(readFileSync(file)).digest("hex")}  ${basename(file)}\n`)
    .join("");
}

function build(root: string, mode: string, revision: string): void {
  if (!["native", "emulated-build-only"].includes(mode)) throw new Error("invalid build mode");
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("invalid source revision");
  const version = versionAt(root);
  for (const step of containerSteps(mode)) run(step, root);
  packageCli(root, version);
  const files = bundleFiles(root).map((file) => {
    const destination = join("/output", `linux-x64-${basename(file)}`);
    copyFileSync(file, destination);
    return destination;
  });
  const bundles = requireBundles(files);
  chmodSync(bundles.appimage, 0o755);
  for (const step of validationSteps(mode, version, bundles)) run(step, root);
  const artifacts = readdirSync("/output")
    .filter((name) => name !== "build-status.json")
    .map((name) => join("/output", name));
  writeFileSync("/output/SHA256SUMS", checksums(artifacts));
  writeFileSync("/output/build-status.json", JSON.stringify(buildManifest(mode, revision, true), null, 2));
}

if (import.meta.main) {
  try {
    build(resolve(import.meta.dir, ".."), process.argv[2] ?? "", process.argv[3] ?? "");
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
