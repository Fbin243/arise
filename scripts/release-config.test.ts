import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ciConfig, denylistPolicy, expectedAssets, macRunner, releaseConfig, validateAssets } from "./release-config.ts";

interface WorkflowStep {
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
}
interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  steps: WorkflowStep[];
  strategy?: { matrix: string };
}
interface Workflow {
  jobs: Record<string, WorkflowJob>;
}

for (const [file, jobName, commands] of [
  ["ci.yml", "desktop-check", ["cargo --version", "cargo clippy --version", "cargo fmt --version"]],
  ["release.yml", "desktop", ["cargo --version", 'rustup target list --installed | grep -qx "$TRIPLE"']],
] as const) {
  test(`${file} confines every Rust cache action to hosted runners and retains self-hosted validation`, async () => {
    const text = await Bun.file(new URL(`../.github/workflows/${file}`, import.meta.url)).text();
    const workflow = Bun.YAML.parse(text) as Workflow;
    const caches = Object.values(workflow.jobs).flatMap((job) => job.steps.filter((step) => step.uses?.startsWith("Swatinem/rust-cache@")));
    expect(caches.length).toBeGreaterThan(0);
    for (const cache of caches) {
      expect(cache.if).toBe("runner.environment == 'github-hosted'");
    }
    const steps = workflow.jobs[jobName]?.steps ?? [];
    expect(steps.find((step) => step.uses?.startsWith("dtolnay/rust-toolchain@"))?.if).toBe("runner.environment == 'github-hosted'");
    const existing = steps.find((step) => step.name === "existing rust toolchain");
    expect(existing?.if).toBe("runner.environment != 'github-hosted'");
    expect(existing?.run?.trim().split("\n")).toEqual([...commands]);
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
  expect(bundle?.run).toBe('bun run --filter @arise/desktop tauri build --target "$TRIPLE" --bundles "$BUNDLES" -- --locked');
  expect(release.jobs["checksums"]?.needs).toEqual(["verify", "cli", "desktop"]);
});

test("dry runs default to self-hosted Apple silicon with both Darwin CLI archives", () => {
  const config = releaseConfig({}, "0.0.0");
  expect(config["tag"]).toBe("v0.0.0");
  expect(JSON.parse(config["desktop_matrix"] ?? "").include).toEqual([
    { os: ["self-hosted", "macOS", "ARM64", "arise"], triple: "aarch64-apple-darwin", target: "darwin-arm64", bundles: "dmg" },
  ]);
  expect(config["desktop_matrix"]).not.toContain("darwin-x64");
  expect(config["desktop_matrix"]).not.toContain("macos-15-intel");
  expect(JSON.parse(config["cli_matrix"] ?? "").include).toEqual([
    { os: ["self-hosted", "macOS", "ARM64", "arise"], name: "macos", targets: "darwin-arm64 darwin-x64", native: "darwin-arm64" },
  ]);
  expect(JSON.parse(config["expected_assets"] ?? "")).toEqual([
    "arise-0.0.0-darwin-arm64.tar.gz",
    "arise-0.0.0-darwin-x64.tar.gz",
    "darwin-arm64-Arise_0.0.0_aarch64.dmg",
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
  expect(JSON.parse(config["expected_assets"] ?? "")).toHaveLength(9);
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
  expect(JSON.parse(config["expected_assets"] ?? "")).toHaveLength(7);
});

test("runner override accepts hosted labels and rejects malformed or injectable values", () => {
  expect(macRunner('["macos-15"]')).toEqual(["macos-15"]);
  expect(releaseConfig({ ARISE_MAC_RUNNER: '["macos-15"]' }, "1.0.0")["mac_runner"]).toBe('["macos-15"]');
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

test("missing content patterns warn for private RCs but cannot pass a public release", () => {
  expect(denylistPolicy("true", [])).toContain("Content denylist scan was not performed");
  expect(denylistPolicy("true", [])).toContain("history scans are mandatory");
  expect(() => denylistPolicy("false", [])).toThrow("Public release requires real denylist patterns");
  expect(() => denylistPolicy(undefined, [])).toThrow("Public release requires real denylist patterns");
  expect(denylistPolicy("true", ["test-only"])).toBeUndefined();
  expect(denylistPolicy("false", ["test-only"])).toBeUndefined();
});

test("workflow always runs the scan before the visibility policy and carries its status to notes", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain("bun run denylist\n          bun scripts/release-config.ts denylist-policy");
  expect(workflow).toMatch(/ARISE_PRIVATE_REPOSITORY: \$\{\{ github\.event\.repository\.private \}\}/);
  expect(workflow).toMatch(/content_scan: \$\{\{ steps\.denylist\.outputs\.content_scan \}\}/);
  expect(workflow).toMatch(/ARISE_CONTENT_SCAN: \$\{\{ needs\.verify\.outputs\.content_scan \}\}/);
});

test("policy command rejects public blank or comment-only configuration and discloses private missing scan", () => {
  const home = mkdtempSync(join(tmpdir(), "arise-release-policy-"));
  try {
    const output = join(home, "output");
    const summary = join(home, "summary");
    const command = ["bun", join(import.meta.dir, "release-config.ts"), "denylist-policy"];
    const env = { ...Bun.env, ARISE_HOME: home, ARISE_DENYLIST: "", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
    const publicMissing = Bun.spawnSync(command, { env: { ...env, ARISE_PRIVATE_REPOSITORY: "false" } });
    expect(publicMissing.exitCode).toBe(1);
    const publicEmpty = Bun.spawnSync(command, {
      env: { ...env, ARISE_PRIVATE_REPOSITORY: "false", ARISE_DENYLIST: "  \n# no configured patterns" },
    });
    expect(publicEmpty.exitCode).toBe(1);
    const privateMissing = Bun.spawnSync(command, { env: { ...env, ARISE_PRIVATE_REPOSITORY: "true" } });
    expect(privateMissing.exitCode).toBe(0);
    expect(privateMissing.stderr.toString()).toContain("::warning::");
    expect(readFileSync(output, "utf8")).toBe("content_scan=false\n");
    expect(readFileSync(summary, "utf8")).toContain("Content denylist scan was not performed");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
