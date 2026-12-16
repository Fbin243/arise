import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ciConfig, expectedAssets, macRunner, releaseConfig, validateAssets } from "./release-config.ts";

interface WorkflowStep {
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface WorkflowJob {
  environment?: string;
  "timeout-minutes"?: number;
  if?: string;
  needs?: string | string[];
  "runs-on"?: string;
  steps: WorkflowStep[];
  strategy?: { matrix: string };
}

test("release signing retains runtime packaging and installs dependencies before the protected signing step", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const packaging = workflow.jobs["cli"]?.steps.find((step) => step.name === "package")?.run ?? "";
  expect(packaging).toContain("dist/build-info.json");
  expect(packaging).toContain('bun scripts/runtime-release.ts "pkg/$stem"');
  const job = workflow.jobs["checksums"];
  expect(job?.environment).toBe("release-signing");
  const steps = job?.steps ?? [];
  const dependencyIndex = steps.findIndex((step) => step.run === "bun install --frozen-lockfile");
  const signingIndex = steps.findIndex((step) => step.run === 'bun scripts/release-signing.ts release "$TAG"');
  const checksumIndex = steps.findIndex((step) => step.name === "checksums");
  expect(dependencyIndex).toBeGreaterThanOrEqual(0);
  expect(signingIndex).toBeGreaterThan(dependencyIndex);
  expect(checksumIndex).toBeGreaterThan(signingIndex);
  expect(steps[signingIndex]?.env).toEqual({
    TAG: `\${{ needs.verify.outputs.tag }}`,
    ARISE_RELEASE_SIGNING_KEY: `\${{ secrets.ARISE_RELEASE_SIGNING_KEY }}`,
    ARISE_RELEASE_KEY_ID: `\${{ vars.ARISE_RELEASE_KEY_ID }}`,
    ARISE_RELEASE_PUBLIC_KEY: `\${{ vars.ARISE_RELEASE_PUBLIC_KEY }}`,
  });
  expect(steps.filter((step) => step.env?.["ARISE_RELEASE_SIGNING_KEY"] !== undefined)).toHaveLength(1);
});
interface Workflow {
  jobs: Record<string, WorkflowJob>;
}

test("release checksums validates, signs and uploads artifacts on GitHub-hosted Ubuntu", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const job = workflow.jobs["checksums"];
  expect(job?.["runs-on"]).toBe("ubuntu-latest");
  expect(job?.needs).toEqual(["verify", "cli", "desktop"]);
  expect(job?.environment).toBe("release-signing");
  const steps = job?.steps ?? [];
  const download = steps.findIndex((step) => step.uses?.startsWith("actions/download-artifact@"));
  const inventory = steps.findIndex((step) => step.run === "bun scripts/release-config.ts validate-assets");
  const signing = steps.findIndex((step) => step.run === 'bun scripts/release-signing.ts release "$TAG"');
  const checksum = steps.findIndex((step) => step.name === "checksums");
  const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
  expect(download).toBeGreaterThanOrEqual(0);
  expect(inventory).toBeGreaterThan(download);
  expect(signing).toBeGreaterThan(inventory);
  expect(checksum).toBeGreaterThan(signing);
  expect(upload).toBeGreaterThan(checksum);
  for (const index of [download, inventory, signing, checksum, upload]) expect(steps[index]?.if).toBeUndefined();
  expect(steps[upload]?.with?.["name"]).toBe("release-assets");
});

test("release publication downloads the signed assets on GitHub-hosted Ubuntu", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const job = workflow.jobs["release"];
  expect(job?.["runs-on"]).toBe("ubuntu-latest");
  expect(job?.needs).toEqual(["verify", "checksums", "provenance"]);
  const steps = job?.steps ?? [];
  const download = steps.findIndex((step) => step.uses?.startsWith("actions/download-artifact@"));
  const publish = steps.findIndex((step) => step.name === "publish");
  expect(download).toBeGreaterThanOrEqual(0);
  expect(publish).toBeGreaterThan(download);
  expect(steps[download]?.with?.["name"]).toBe("release-assets");
});

test("release verification composes upstream path policy with full security gates", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const steps = workflow.jobs["verify"]?.steps ?? [];
  const commands = ["bun run forbidden-paths", "bun run check", "bun run audit"];
  let previous = -1;
  for (const command of commands) {
    const index = steps.findIndex((step) => step.run === command);
    expect(index).toBeGreaterThan(previous);
    expect(steps[index]?.if).toBeUndefined();
    expect(steps[index]?.env?.["ARISE_DENYLIST"]).toBeUndefined();
    previous = index;
  }
});

test("the primary CI gate preserves every full-check coverage and schema command in order", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as Workflow;
  const steps = workflow.jobs["check"]?.steps ?? [];
  const commands = [
    "bun scripts/config-schema.ts --check",
    "bun run test:coverage",
    "bun run coverage",
    "bun run coverage:diff",
    "bun run build",
  ];
  let previous = -1;
  for (const command of commands) {
    const index = steps.findIndex((step) => step.run === command);
    expect(index).toBeGreaterThan(previous);
    expect(steps[index]?.if).toBeUndefined();
    previous = index;
  }
  expect(steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"]).toBe(0);
});

test("binary CI avoids the capacity-constrained hosted ARM pool without changing other runners", async () => {
  const ci = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as Workflow;
  expect(ci.jobs["binary"]?.["runs-on"]).toBe(`\${{ contains(matrix.os, 'macos-15') && 'macos-15-intel' || matrix.os }}`);
  expect(ci.jobs["binary"]?.strategy?.matrix).toBe(`\${{ fromJSON(needs.check.outputs.ci_matrix) }}`);
  expect(ci.jobs["binary"]?.steps.find((step) => step.run === "bun run build:binary --host")?.if).toBeUndefined();
  expect(ci.jobs["desktop-check"]?.["runs-on"]).toBe(`\${{ matrix.os }}`);
});

test("only macOS CI confirms isolated slow starts without raising its startup limit", async () => {
  const ci = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as Workflow;
  const smoke = (ci.jobs["binary"]?.steps ?? []).filter((step) => step.run?.startsWith("bun run binary:smoke "));
  const command = "bun run binary:smoke --no-build --idle=10 --startup-ms=5000";
  expect(smoke.map(({ if: condition, run }) => ({ if: condition, run }))).toEqual([
    { if: "runner.os == 'macOS'", run: `${command} --confirm-slow-startup` },
    { if: "runner.os == 'Linux'", run: command },
  ]);
  const release = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(release).not.toContain("--confirm-slow-startup");
});

test("release Mac builds upload from hosted runners even with a self-hosted verification override", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const verify = workflow.jobs["verify"];
  expect(verify?.["runs-on"]).toBe(`\${{ fromJSON(vars.ARISE_MAC_RUNNER || '["self-hosted","macOS","ARM64","arise"]') }}`);
  expect(verify?.steps.find((step) => step.run === "bun scripts/release-config.ts")?.env?.["ARISE_MAC_RUNNER"]).toBeUndefined();
  const config = releaseConfig({ ARISE_MAC_RUNNER: '["self-hosted","macOS","ARM64","arise"]', LINUX_RELEASE: "true" }, "1.0.0");
  for (const [job, platform, linuxRunner, artifactKey] of [
    ["cli", "native", "ubuntu-latest", "name"],
    ["desktop", "target", "ubuntu-22.04", "target"],
  ] as const) {
    const matrix = `${job}_matrix`;
    expect(workflow.jobs[job]?.["runs-on"]).toBe(`\${{ matrix.os }}`);
    expect(workflow.jobs[job]?.strategy?.matrix).toBe(`\${{ fromJSON(needs.verify.outputs.${matrix}) }}`);
    expect(JSON.parse(config[matrix] ?? "").include).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ os: ["macos-15"], [platform]: "darwin-arm64" }),
        expect.objectContaining({ os: [linuxRunner], [platform]: "linux-x64" }),
      ]),
    );
    const upload = workflow.jobs[job]?.steps.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(upload?.with?.["name"]).toBe(`${job}-\${{ matrix.${artifactKey} }}`);
    expect(upload?.if).toBeUndefined();
  }
});

test("release smoke uses the Mac CI startup budget in one sample and keeps the Linux default", async () => {
  const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  const cliSmoke = workflow.jobs["cli"]?.steps.filter((step) => step.run?.startsWith("bun run binary:smoke "));
  const command = 'bun run binary:smoke --no-build --binary="dist/arise-$NATIVE" --idle=60';
  expect(cliSmoke?.map(({ if: condition, run }) => ({ condition, run }))).toEqual([
    { condition: "runner.os == 'macOS'", run: `${command} --startup-ms=5000` },
    { condition: "runner.os == 'Linux'", run: command },
  ]);
  const steps = workflow.jobs["desktop"]?.steps;
  expect(
    steps
      ?.find((step) => step.name === "smoke the macOS bundle")
      ?.run?.trim()
      .split("\n")
      .at(-1),
  ).toBe('bun run binary:smoke --no-build --binary="$sidecar" --idle=5 --startup-ms=5000');
  expect(
    steps
      ?.find((step) => step.name === "smoke the Linux bundles")
      ?.run?.split("\n")
      .find((line) => line.includes("binary:smoke"))
      ?.trim(),
  ).toBe('bun run binary:smoke --no-build --binary="$sidecar" --idle=5');
});

test("retrying the primary CI check moves it and downstream Mac jobs off the original runner", async () => {
  const ci = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as Workflow;
  const check = ci.jobs["check"];
  const runner = `github.run_attempt != '1' && '["macos-15"]' || vars.ARISE_MAC_RUNNER`;
  expect(check?.["runs-on"]).toBe(`\${{ fromJSON(${runner} || '["self-hosted","macOS","ARM64","arise"]') }}`);
  expect(check?.steps.find((step) => step.run === "bun scripts/release-config.ts ci")?.env?.["ARISE_MAC_RUNNER"]).toBe(`\${{ ${runner} }}`);
  expect(ciConfig({ ARISE_MAC_RUNNER: '["macos-15"]' })["ci_matrix"]).toBe('{"include":[{"os":["macos-15"]}]}');
});

for (const [file, jobName] of [
  ["ci.yml", "desktop-check"],
  ["release.yml", "desktop"],
] as const) {
  test(`${file} confines Rust setup to hosted runners and keeps cache downloads out of desktop CI`, async () => {
    const text = await Bun.file(new URL(`../.github/workflows/${file}`, import.meta.url)).text();
    const workflow = Bun.YAML.parse(text) as Workflow;
    const caches = Object.values(workflow.jobs).flatMap((job) => job.steps.filter((step) => step.uses?.startsWith("Swatinem/rust-cache@")));
    const steps = workflow.jobs[jobName]?.steps ?? [];
    expect(steps.find((step) => step.uses?.startsWith("dtolnay/rust-toolchain@"))?.if).toBe("runner.environment == 'github-hosted'");
    const existing = steps.find((step) => step.name === "existing rust toolchain");
    if (file === "ci.yml") {
      expect(caches).toHaveLength(0);
      expect(existing?.if).toBe("runner.environment != 'github-hosted'");
      expect(existing?.run?.trim().split("\n")).toEqual(["cargo --version", "cargo clippy --version", "cargo fmt --version"]);
    } else {
      expect(caches).toHaveLength(1);
      expect(caches[0]?.if).toBe("runner.environment == 'github-hosted'");
      expect(existing).toBeUndefined();
    }
  });
}

test("Rust cache safety retains required desktop jobs and enabled-platform gates", async () => {
  const ci = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as Workflow;
  expect(ci.jobs["check"]?.if).toBe(
    `(github.event.repository.private || vars.ARISE_MAC_RUNNER == '["macos-15"]') && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)`,
  );
  expect(ci.jobs["linux-check"]?.if).toBe("vars.ARISE_LINUX_CI == 'true'");
  expect(ci.jobs["desktop-check"]?.if).toBeUndefined();
  expect(ci.jobs["desktop-check"]?.needs).toBe("check");
  expect(ci.jobs["desktop-check"]?.strategy?.matrix).toMatch(/^\$\{\{ fromJSON\(needs\.check\.outputs\.ci_matrix\) \}\}$/);
  expect(ci.jobs["desktop-check"]?.steps.find((step) => step.run === "bun run desktop:check")?.if).toBeUndefined();
  expect(ci.jobs["desktop-check"]?.steps.some((step) => step.run === "bun run desktop:check")).toBe(true);
  const release = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
  expect(release.jobs["verify"]?.if).toBe(`github.event.repository.private || vars.ARISE_MAC_RUNNER == '["macos-15"]'`);
  expect(release.jobs["desktop"]?.if).toBeUndefined();
  expect(release.jobs["desktop"]?.needs).toBe("verify");
  expect(release.jobs["desktop"]?.strategy?.matrix).toMatch(/^\$\{\{ fromJSON\(needs\.verify\.outputs\.desktop_matrix\) \}\}$/);
  const bundle = release.jobs["desktop"]?.steps.find((step) => step.name === "bundle");
  expect(bundle?.if).toBeUndefined();
  expect(bundle?.run).toBe('bun run --filter @arise/desktop tauri build --target "$TRIPLE" --bundles "$BUNDLES" --no-sign -- --locked');
  expect(release.jobs["checksums"]?.needs).toEqual(["verify", "cli", "desktop"]);
});

test("dry runs build on hosted Apple silicon with both Darwin CLI archives", () => {
  const config = releaseConfig({}, "0.0.0");
  expect(config["tag"]).toBe("v0.0.0");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toEqual([
    { os: ["macos-15"], triple: "aarch64-apple-darwin", target: "darwin-arm64", bundles: "app" },
  ]);
  expect(config["desktop_matrix"]).not.toContain("darwin-x64");
  expect(config["desktop_matrix"]).not.toContain("macos-15-intel");
  expect(JSON.parse(config["cli_matrix"] ?? "").include).toEqual([
    { os: ["macos-15"], name: "macos", targets: "darwin-arm64 darwin-x64", native: "darwin-arm64" },
  ]);
  expect(JSON.parse(config["expected_assets"] ?? "")).toEqual([
    "arise-0.0.0-darwin-arm64.tar.gz",
    "arise-0.0.0-darwin-x64.tar.gz",
    "darwin-arm64-Arise_0.0.0_aarch64.app.tar.gz",
    "darwin-arm64-Arise_0.0.0_aarch64.dmg",
    "darwin-arm64-desktop-build.json",
  ]);
});

test("dispatch tag wins over the ref and optional arm runners require opt-in", () => {
  const config = releaseConfig(
    { INPUT_TAG: "v1.0.0-rc.1", GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.0.0", ARM_RUNNERS: "true", LINUX_RELEASE: "true" },
    "0.0.0",
  );
  expect(config["version"]).toBe("1.0.0-rc.1");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toHaveLength(3);
  expect(config["desktop_matrix"]).not.toContain("macos-15-intel");
  expect(JSON.parse(config["cli_matrix"] ?? "").include.map((row: { native: string }) => row.native)).toEqual([
    "darwin-arm64",
    "linux-x64",
    "linux-arm64",
  ]);
  expect(JSON.parse(config["expected_assets"] ?? "")).toHaveLength(13);
  expect(releaseConfig({ GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v2.0.0" }, "0.0.0")["tag"]).toBe("v2.0.0");
});

test("CLI cross-compilation retains the Intel archive without an Intel runner", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toMatch(/matrix: \$\{\{ fromJSON\(needs\.verify\.outputs\.cli_matrix\) \}\}/);
  expect(workflow).toContain("bun scripts/release-config.ts validate-assets");
  expect(workflow).not.toContain("macos-15-intel");
});

test("Linux needs exact explicit opt-in even when optional desktop ARM is enabled", () => {
  for (const LINUX_RELEASE of [undefined, "", "false", "TRUE"]) {
    const config = releaseConfig({ LINUX_RELEASE, ARM_RUNNERS: "true" }, "1.0.0");
    expect(config["cli_matrix"]).not.toContain("linux");
    expect(config["desktop_matrix"]).not.toContain("linux");
  }
  const config = releaseConfig({ LINUX_RELEASE: "true" }, "1.0.0");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toHaveLength(2);
  expect(JSON.parse(config["expected_assets"] ?? "")).toHaveLength(10);
});

test("runner override accepts hosted labels and rejects malformed or injectable values", () => {
  expect(macRunner('["macos-15"]')).toEqual(["macos-15"]);
  for (const value of ['"macos-15"', "[]", "[1]", "null", '["bad\\nlabel"]', "invalid"]) {
    expect(() => macRunner(value)).toThrow();
  }
});

test("CI defaults to Mac only and keeps Linux opt-in", async () => {
  expect(JSON.parse(ciConfig({})["ci_matrix"] ?? "").include).toHaveLength(1);
  expect(JSON.parse(ciConfig({ LINUX_CI: "true" })["ci_matrix"] ?? "").include).toEqual([
    { os: ["self-hosted", "macOS", "ARM64", "arise"] },
    { os: ["ubuntu-22.04"] },
  ]);
  const workflow = await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text();
  expect(workflow).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(workflow).toContain("github.event.repository.private");
  expect(workflow).toContain("if: vars.ARISE_LINUX_CI == 'true'");
  expect(workflow).not.toContain("  macos-test:");
});

test("asset inventory rejects missing and unexpected artifacts", () => {
  const assets = expectedAssets("1.0.0", ["darwin-arm64"], ["darwin-arm64", "linux-x64", "linux-arm64"]);
  expect(assets).toContain("linux-arm64-Arise_1.0.0_arm64.deb");
  expect(assets).toContain("linux-arm64-Arise_1.0.0_aarch64.AppImage");
  expect(() => validateAssets(assets, assets.toReversed())).not.toThrow();
  expect(() => validateAssets(assets, assets.slice(1))).toThrow("inventory");
  expect(() => validateAssets(assets, [...assets, "unexpected"])).toThrow("inventory");
});

test("configuration and inventory commands write outputs and fail closed", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-release-config-"));
  const script = join(import.meta.dir, "release-config.ts");
  const output = join(root, "output");
  try {
    const env = { ...Bun.env, GITHUB_OUTPUT: output, ARISE_MAC_RUNNER: '["macos-15"]', LINUX_CI: "true", INPUT_TAG: "v1.0.0" };
    expect(Bun.spawnSync(["bun", script, "ci"], { cwd: root, env }).exitCode).toBe(0);
    expect(readFileSync(output, "utf8")).toContain("ci_matrix=");
    expect(Bun.spawnSync(["bun", script], { cwd: root, env }).exitCode).toBe(0);
    expect(readFileSync(output, "utf8")).toContain("expected_assets=");
    mkdirSync(join(root, "release"));
    writeFileSync(join(root, "release", "asset"), "");
    expect(Bun.spawnSync(["bun", script, "validate-assets"], { cwd: root, env: { ...env, EXPECTED_ASSETS: '["asset"]' } }).exitCode).toBe(
      0,
    );
    expect(Bun.spawnSync(["bun", script, "validate-assets"], { cwd: root, env: { ...env, EXPECTED_ASSETS: "[]" } }).exitCode).toBe(1);
    expect(Bun.spawnSync(["bun", script, "validate-assets"], { cwd: root, env: { ...env, EXPECTED_ASSETS: "null" } }).exitCode).toBe(1);
    expect(Bun.spawnSync(["bun", script, "ci"], { cwd: root, env: { ...env, GITHUB_OUTPUT: undefined } }).exitCode).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects shell and output-file injection before writing outputs", () => {
  for (const tag of ["v1.0.0\nbad=value", "v1.0.0\n", "$(touch bad)", "v1.0.0;exit", "v1.0.0-beta.1"]) {
    expect(() => releaseConfig({ INPUT_TAG: tag }, "0.0.0")).toThrow("must look like");
  }
});

test("CI and release require forbidden paths without a private pattern or scan-status dependency", async () => {
  for (const file of ["ci.yml", "release.yml"]) {
    const workflow = await Bun.file(new URL(`../.github/workflows/${file}`, import.meta.url)).text();
    expect(workflow).toContain("run: bun run forbidden-paths");
    expect(workflow).not.toContain("denylist");
    expect(workflow).not.toContain("ARISE_DENYLIST");
    expect(workflow).not.toContain("content_scan");
    expect(workflow).not.toContain("ARISE_CONTENT_SCAN");
    expect(workflow).not.toContain("ARISE_PRIVATE_REPOSITORY");
    expect(workflow).toContain("run: bun run check");
    expect(workflow).toContain("run: bun run audit");
  }
});

test("configuration rejects obsolete or unknown commands without writing scan outputs", () => {
  const home = mkdtempSync(join(tmpdir(), "arise-release-command-"));
  try {
    const output = join(home, "output");
    for (const command of ["denylist-policy", "unknown"]) {
      const result = Bun.spawnSync(["bun", join(import.meta.dir, "release-config.ts"), command], {
        env: { ...Bun.env, GITHUB_OUTPUT: output },
      });
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("usage:");
    }
    expect(Bun.file(output).size).toBe(0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
