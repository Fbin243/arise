import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addedLines, coverageBase, isMeasured, measureDiff } from "./diff-coverage.js";
import { parseLcov } from "./lcov.js";

const diff = [
  "+++ b/packages/core/src/a.ts",
  "@@ -1,2 +1,3 @@",
  "@@ -9 +10 @@",
  "@@ -20,2 +30,0 @@",
  "+++ b/packages/server/src/s.ts",
  "@@ -0,0 +1,2 @@",
  "+++ /dev/null",
].join("\n");

function repository(): { root: string; run: (args: string[]) => string } {
  const root = mkdtempSync(join(tmpdir(), "arise-coverage-base-"));
  const run = (args: string[]): string => {
    const result = Bun.spawnSync(
      ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, env: { HOME: root, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" } },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
  run(["init", "--template=", "-b", "feature"]);
  run(["commit", "--allow-empty", "-m", "fixture"]);
  return { root, run };
}

interface CiStep {
  uses?: string;
  if?: string;
  run?: string;
  with?: Record<string, unknown>;
}

for (const job of ["check", "linux-check"]) {
  it(`${job} measures the tested PR changes with shallow checkout and no fetch of main`, async () => {
    const workflow = Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()) as {
      jobs: Record<string, { steps: CiStep[] }>;
    };
    const steps = workflow.jobs[job]?.steps ?? [];
    const index = steps.findIndex((step) => step.uses?.startsWith("actions/checkout@"));
    const depth = steps[index]?.with?.["fetch-depth"];
    expect(depth).toBe(2);
    expect(steps[index]?.with?.["persist-credentials"]).toBe(false);
    const baseStep = steps[index + 1];
    expect(baseStep?.if).toBe("github.event_name == 'pull_request'");
    const script = baseStep?.run;
    if (typeof script !== "string") throw new Error("Missing coverage base step");

    const { root, run } = repository();
    try {
      writeFileSync(join(root, "feature.txt"), "feature\n");
      run(["add", "feature.txt"]);
      run(["commit", "-m", "feature change"]);
      run(["checkout", "-b", "main", "HEAD^"]);
      writeFileSync(join(root, "main.txt"), "main\n");
      run(["add", "main.txt"]);
      run(["commit", "-m", "main change"]);
      const base = run(["rev-parse", "HEAD"]);
      run(["merge", "--no-ff", "feature", "-m", "synthetic merge"]);
      run(["update-ref", "refs/pull/1/merge", "HEAD"]);

      const checkout = mkdtempSync(join(root, "checkout-"));
      const git = (args: string[]): string => run(["-C", checkout, ...args]);
      git(["init", "--template="]);
      git(["fetch", "--no-tags", `--depth=${String(depth)}`, root, "+refs/pull/1/merge:refs/remotes/pull/1/merge"]);
      git(["checkout", "--detach", "refs/remotes/pull/1/merge"]);
      expect(git(["rev-parse", "--is-shallow-repository"])).toBe("true");
      expect(() => coverageBase(checkout)).toThrow("main ref missing");
      const setup = Bun.spawnSync(["bash", "-eo", "pipefail", "-c", script], { cwd: checkout });
      expect(setup.stderr.toString()).toBe("");
      expect(setup.exitCode).toBe(0);
      expect(coverageBase(checkout)).toBe(base);
      expect(git(["diff", "--name-only", base])).toBe("feature.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

describe("coverageBase", () => {
  it("fails closed without a main ref instead of silently skipping coverage", () => {
    const { root } = repository();
    try {
      expect(() => coverageBase(root)).toThrow("main ref missing");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses fetched origin/main without a local main and prefers it over stale local main", () => {
    const { root, run } = repository();
    try {
      const old = run(["rev-parse", "HEAD"]);
      run(["commit", "--allow-empty", "-m", "next"]);
      const current = run(["rev-parse", "HEAD"]);
      run(["update-ref", "refs/remotes/origin/main", current]);
      expect(coverageBase(root)).toBe(current);
      run(["branch", "main", old]);
      expect(coverageBase(root)).toBe(current);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports local main offline and refuses unrelated history", () => {
    const { root, run } = repository();
    try {
      const original = run(["rev-parse", "HEAD"]);
      run(["branch", "main", original]);
      expect(coverageBase(root)).toBe(original);
      run(["checkout", "--orphan", "unrelated"]);
      run(["commit", "--allow-empty", "-m", "unrelated"]);
      expect(() => coverageBase(root)).toThrow("no merge base");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("addedLines", () => {
  it("expands hunks of the new file", () => {
    const added = addedLines(diff);
    expect(added.get("packages/core/src/a.ts")).toEqual([1, 2, 3, 10]);
    expect(added.get("packages/server/src/s.ts")).toEqual([1, 2]);
  });
});

describe("measureDiff", () => {
  const coverage = parseLcov(
    [
      "SF:packages/core/src/a.ts",
      "DA:1,1",
      "DA:2,0",
      "DA:10,4",
      "end_of_record",
      "SF:packages/server/src/s.ts",
      "DA:1,1",
      "end_of_record",
    ].join("\n"),
  );

  it("splits strict and loose buckets and ignores non executable lines", () => {
    const result = measureDiff(addedLines(diff), coverage, () => false);
    expect(result.strict).toEqual({ hit: 2, total: 3 });
    expect(result.loose).toEqual({ hit: 1, total: 1 });
    expect(result.uncovered).toEqual([{ file: "packages/core/src/a.ts", line: 2 }]);
  });

  it("measures only typescript package sources", () => {
    expect(isMeasured("packages/core/src/a.ts")).toBe(true);
    expect(isMeasured("packages/core/src/a.test.ts")).toBe(false);
    expect(isMeasured("packages/dashboard/src/a.ts")).toBe(false);
    expect(isMeasured("packages/server/src/a.tsx")).toBe(false);
    expect(isMeasured("scripts/a.ts")).toBe(false);
  });
});
