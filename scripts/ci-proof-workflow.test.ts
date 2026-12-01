import { expect, test } from "bun:test";
import { object } from "./ci-proof-data.js";

async function workflow(path = "ci.yml") {
  return object(Bun.YAML.parse(await Bun.file(new URL(`../.github/workflows/${path}`, import.meta.url)).text()));
}

function steps(job: unknown): Record<string, unknown>[] {
  const value = object(job)["steps"];
  if (!Array.isArray(value)) throw new Error("missing workflow steps");
  return value.map(object);
}

test("identity capture is isolated before tests and all test jobs pin the same captured checkout", async () => {
  const jobs = object((await workflow())["jobs"]);
  const capture = object(jobs["capture"]);
  expect(capture["runs-on"]).toBe("ubuntu-latest");
  expect(object(capture["outputs"])["artifact_id"]).toBe(`\${{ steps.upload.outputs.artifact-id }}`);
  expect(
    steps(capture)
      .filter((step) => typeof step["run"] === "string")
      .map((step) => step["run"]),
  ).toEqual(["bun scripts/ci-proof-capture.ts"]);
  expect(steps(capture).some((step) => String(step["uses"]).includes("cache"))).toBe(false);
  expect(object(jobs["check"])["needs"]).toBe("capture");
  for (const name of ["check", "binary", "linux-check", "desktop-check"]) {
    const checkout = steps(jobs[name]).find((step) => String(step["uses"]).startsWith("actions/checkout@"));
    const ref = object(checkout?.["with"])["ref"];
    expect(String(ref)).toContain("outputs.tested_sha");
  }
});

test("receipt has read-only API access, complete dependencies and no installs or source tests", async () => {
  const jobs = object((await workflow())["jobs"]);
  const receipt = object(jobs["receipt"]);
  expect(receipt["runs-on"]).toBe("ubuntu-latest");
  expect(receipt["needs"]).toEqual(["capture", "check", "binary", "linux-check", "desktop-check"]);
  expect(receipt["permissions"]).toEqual({ contents: "read", actions: "read" });
  const validation = steps(receipt).find((step) => step["run"] === "bun scripts/ci-proof.ts receipt");
  expect(object(validation?.["env"])["CAPTURE_ARTIFACT_ID"]).toBe(`\${{ needs.capture.outputs.artifact_id }}`);
  expect(object(validation?.["env"])["CAPTURE_ARTIFACT_DIGEST"]).toBe(`\${{ needs.capture.outputs.artifact_digest }}`);
  expect(
    steps(receipt)
      .filter((step) => typeof step["run"] === "string")
      .map((step) => step["run"]),
  ).toEqual(["bun scripts/ci-proof.ts receipt"]);
  for (const name of ["capture", "receipt"]) {
    const upload = steps(jobs[name]).find((step) => String(step["uses"]).startsWith("actions/upload-artifact@"));
    expect(object(upload?.["with"])["name"]).toContain(`ci-${name === "capture" ? "identity" : "receipt"}-`);
    expect(object(upload?.["with"])["if-no-files-found"]).toBe("error");
  }
});

test("stage-one bootstrap deliberately retains full PR/main/release gates and native parallel remains opt-in", async () => {
  const ci = object((await workflow())["jobs"]);
  const release = object((await workflow("release.yml"))["jobs"]);
  expect(steps(ci["check"]).some((step) => step["run"] === "bun run test:coverage")).toBe(true);
  expect(steps(release["verify"]).some((step) => step["run"] === "bun run check")).toBe(true);
  expect(steps(release["verify"]).some((step) => step["run"] === "bun run audit")).toBe(true);
  const pkg = object(await Bun.file(new URL("../package.json", import.meta.url)).json());
  expect(object(pkg["scripts"])["test:coverage"]).not.toContain("--parallel");
});
