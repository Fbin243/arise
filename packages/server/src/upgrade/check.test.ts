import { describe, expect, test } from "bun:test";
import { type CheckDeps, assetNameFor, releaseProblem, runCheck } from "./check.js";
import { createIdentity } from "./identity.js";
import { MANIFEST_FILE, SIGNATURE_FILE } from "./metadata.js";
import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource } from "./releases.js";
import { SourceError } from "./source.js";

const installation = {
  kind: "standalone-binary",
  applyMechanism: "daemon",
  canApply: true,
  reason: "ok",
  destination: "/x/arise",
  manual: null,
} as const;

function release(
  version: string,
  assets: string[] = [assetNameFor(version, "darwin", "arm64"), MANIFEST_FILE, SIGNATURE_FILE],
): ReleaseInfo {
  return {
    tag: `v${version}`,
    version,
    prerelease: version.includes("-"),
    publishedAt: null,
    notesUrl: `https://example.test/${version}`,
    assets: assets.map((name) => ({ name, size: 1, url: `https://api.github.com/${name}` })),
  };
}

function deps(releases: ReleaseInfo[] | SourceError, current = "1.0.0"): CheckDeps {
  const source: ReleaseSource = {
    list: () => (releases instanceof SourceError ? Promise.reject(releases) : Promise.resolve({ status: "ok", releases, etag: undefined })),
    download: () => Promise.resolve(new Uint8Array()),
  };
  const identity = { ...createIdentity("hash", installation, "boot"), productVersion: current };
  return { identity: () => identity, catalog: new ReleaseCatalog(source), platform: "darwin", arch: "arm64" };
}

describe("runCheck", () => {
  test("reports an available upgrade for a signed release with a platform asset", async () => {
    const view = await runCheck(deps([release("1.1.0"), release("1.0.0")]), "stable");
    expect(view).toMatchObject({
      availability: "available",
      updateAvailable: true,
      latest: { version: "1.1.0", signed: true },
      reason: null,
      stale: false,
    });
    expect(view.current.version).toBe("1.0.0");
    expect(view.checkedAt).not.toBeNull();
  });

  test("equal or older releases are up to date, never a downgrade offer", async () => {
    expect((await runCheck(deps([release("1.0.0")]), "stable")).availability).toBe("up-to-date");
    expect((await runCheck(deps([release("0.9.0")]), "stable")).updateAvailable).toBe(false);
  });

  test("a stable release is newer than the candidate it follows", async () => {
    const view = await runCheck(deps([release("1.0.0")], "1.0.0-rc.2"), "stable");
    expect(view).toMatchObject({ availability: "available", updateAvailable: true });
  });

  test("the stable channel ignores candidates and prerelease opts in", async () => {
    const releases = [release("1.1.0-rc.1"), release("1.0.0")];
    expect((await runCheck(deps(releases), "stable")).updateAvailable).toBe(false);
    expect(await runCheck(deps(releases), "prerelease")).toMatchObject({
      availability: "available",
      latest: { version: "1.1.0-rc.1", prerelease: true },
    });
  });

  test("an unsigned release or a missing platform asset is unavailable with a reason", async () => {
    const unsigned = await runCheck(deps([release("1.1.0", [assetNameFor("1.1.0", "darwin", "arm64")])]), "stable");
    expect(unsigned).toMatchObject({
      availability: "unavailable",
      updateAvailable: true,
      reason: { code: "unsigned-release" },
      latest: { signed: false },
    });
    const linuxOnly = await runCheck(
      deps([release("1.1.0", [assetNameFor("1.1.0", "linux", "x64"), MANIFEST_FILE, SIGNATURE_FILE])]),
      "stable",
    );
    expect(linuxOnly).toMatchObject({ availability: "unavailable", reason: { code: "no-asset-for-platform" } });
  });

  test("failures are unknown, never up to date", async () => {
    for (const code of ["offline", "timeout", "unauthorized", "rate-limited", "not-found"] as const) {
      const view = await runCheck(deps(new SourceError(code, code)), "stable");
      expect(view).toMatchObject({ availability: "unknown", updateAvailable: false, reason: { code }, checkedAt: null });
    }
  });

  test("an empty channel is reported rather than assumed current", async () => {
    expect(await runCheck(deps([release("1.1.0-rc.1")]), "stable")).toMatchObject({
      availability: "unknown",
      reason: { code: "no-releases" },
    });
  });

  test("includes the installation capability so the UI can explain unsupported installs", async () => {
    expect((await runCheck(deps([]), "stable")).installation).toEqual(installation);
  });
});

test("releaseProblem is null for a complete release", () => {
  expect(releaseProblem(release("2.0.0"), "darwin", "arm64")).toBeNull();
});
