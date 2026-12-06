import { expect, test } from "bun:test";
import { cleanupReleaseArtifacts } from "./release-artifact-cleanup.js";

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  "timeout-minutes"?: number;
  "continue-on-error"?: boolean;
  with?: Record<string, unknown>;
}

interface Workflow {
  jobs: Record<string, { steps: Step[]; needs?: string[]; permissions?: Record<string, string>; if?: string; "timeout-minutes"?: number }>;
}

async function workflow(): Promise<Workflow> {
  return Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text()) as Workflow;
}

for (const [job, kind] of [
  ["cli", "upload"],
  ["desktop", "upload"],
  ["checksums", "download"],
  ["checksums", "upload"],
  ["release", "download"],
] as const) {
  test(`${job} ${kind} retries once within a bound and fails closed on the final attempt`, async () => {
    const steps = (await workflow()).jobs[job]?.steps ?? [];
    const transfers = steps.filter((step) => step.uses?.startsWith(`actions/${kind}-artifact@`));
    expect(transfers).toHaveLength(2);
    const [first, retry] = transfers;
    expect(first?.id).toBe(kind);
    expect(first?.if).toBeUndefined();
    expect(first?.["continue-on-error"]).toBe(true);
    expect(retry?.["continue-on-error"]).toBeUndefined();
    expect(retry?.if).toBe(`\${{ !cancelled() && steps.${kind}.outcome == 'failure' }}`);
    expect(first?.["timeout-minutes"]).toBe(10);
    expect(retry?.["timeout-minutes"]).toBe(10);
    expect(first?.uses).toBe(retry?.uses);
    if (kind === "upload") {
      expect(first?.with?.["retention-days"]).toBe(1);
      expect(first?.with?.["compression-level"]).toBe(0);
      expect(first?.with?.["if-no-files-found"]).toBe("error");
      expect(retry?.with).toEqual({ ...first?.with, overwrite: true });
    } else {
      expect(retry?.with).toEqual(first?.with);
    }
  });
}

test("only a successful publication starts cleanup with artifact deletion permissions", async () => {
  const jobs = (await workflow()).jobs;
  const cleanup = jobs["cleanup"];
  expect(cleanup?.needs).toEqual(["release"]);
  expect(cleanup?.if).toBeUndefined();
  expect(cleanup?.permissions).toEqual({ contents: "read", actions: "write" });
  expect(cleanup?.steps.at(-1)?.run).toBe('bun scripts/release-artifact-cleanup.ts "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID"');
  expect(jobs["release"]?.permissions).toEqual({ contents: "write" });
});

test("cleanup lists only the current run and deletes the returned release artifact IDs", () => {
  const calls: string[][] = [];
  cleanupReleaseArtifacts("owner/repo", "42", (args) => {
    calls.push(args);
    return calls.length === 1 ? "12\n34\n" : "";
  });
  expect(calls).toEqual([
    [
      "api",
      "--paginate",
      "repos/owner/repo/actions/runs/42/artifacts?per_page=100",
      "--jq",
      '.artifacts[] | select(.name == "release-assets" or (.name | startswith("cli-") or startswith("desktop-"))) | .id',
    ],
    ["api", "--method", "DELETE", "repos/owner/repo/actions/artifacts/12"],
    ["api", "--method", "DELETE", "repos/owner/repo/actions/artifacts/34"],
  ]);
});

test("cleanup never deletes anything when the list is empty or malformed", () => {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    return calls.length === 1 ? "" : "12\ninvalid\n";
  };
  cleanupReleaseArtifacts("owner/repo", "42", run);
  expect(() => cleanupReleaseArtifacts("owner/repo", "42", run)).toThrow("Invalid release artifact ID");
  expect(calls.map((args) => args[1])).toEqual(["--paginate", "--paginate"]);
});

test("artifact retries never repeat signing, publication, tests or startup smoke", async () => {
  const jobs = (await workflow()).jobs;
  for (const [job, needle] of [
    ["checksums", 'bun scripts/release-signing.ts release "$TAG"'],
    ["release", 'gh release create "$TAG"'],
    ["verify", "bun run test:native"],
    ["cli", "bun run binary:smoke"],
  ] as const) {
    const steps = jobs[job]?.steps ?? [];
    const matching = steps.filter((step) => step.run?.includes(needle));
    expect(matching.length).toBeGreaterThan(0);
    for (const step of matching) expect(step["continue-on-error"]).toBeUndefined();
  }
  expect(jobs["release"]?.["timeout-minutes"]).toBe(30);
});

test("release verification fetches only the tag commit and main history before checking", async () => {
  const steps = (await workflow()).jobs["verify"]?.steps ?? [];
  const checkout = steps.findIndex((step) => step.uses?.startsWith("actions/checkout@"));
  expect(steps[checkout]?.with?.["fetch-depth"]).toBe(1);
  expect(steps[checkout]?.with?.["persist-credentials"]).toBe(false);
  const fetch = steps.findIndex((step) => step.run?.includes("+refs/heads/main:refs/remotes/origin/main"));
  expect(fetch).toBe(checkout + 1);
  expect(steps[fetch]?.run).toContain("--unshallow");
  expect(steps[fetch]?.run).toContain('"$(git rev-parse HEAD)"');
  expect(steps[fetch]?.run).not.toContain("refs/heads/*");
  const ancestry = steps.findIndex((step) => step.run?.includes("git merge-base --is-ancestor HEAD origin/main"));
  const check = steps.findIndex((step) => step.run === "bun run check");
  expect(ancestry).toBeGreaterThan(fetch);
  expect(check).toBeGreaterThan(fetch);
});
