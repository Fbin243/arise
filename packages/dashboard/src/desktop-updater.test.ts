import { expect, test } from "bun:test";
import { type DesktopSnapshot, desktopSnapshot } from "./desktop-updater";

const snapshot: DesktopSnapshot = {
  protocol: 1, shellVersion: "1.2.0", target: "darwin-aarch64", canReview: true, canDownload: true, canInstall: false,
  blocker: "Recovery unavailable", phase: "available", downloaded: 0, error: null,
  review: {
    id: "native-review", version: "2.0.0", notes: "<script>never execute</script>", publishedAt: "2026-12-02T00:00:00.000Z",
    package: { size: 100, buildId: "build", sha256: "hash" },
  },
};

test("native review data is narrowed without treating publication support as apply capability", () => {
  expect(desktopSnapshot(snapshot)).toEqual(snapshot);
  expect(desktopSnapshot({ ...snapshot, canInstall: true })).toMatchObject({ canInstall: true });
  expect(desktopSnapshot({ ...snapshot, review: null, target: null })).toMatchObject({ review: null, target: null, canInstall: false });
});

test("incompatible, malformed and unsafe native snapshots fail closed", () => {
  for (const value of [
    null, true, {}, { ...snapshot, protocol: 2 }, { ...snapshot, canInstall: true, target: "linux-x86_64-deb" },
    { ...snapshot, canDownload: 1 }, { ...snapshot, phase: "unknown" },
    { ...snapshot, downloaded: -1 }, { ...snapshot, downloaded: NaN }, { ...snapshot, downloaded: 101 },
    { ...snapshot, downloaded: 1.5 }, { ...snapshot, error: {} }, { ...snapshot, review: {} },
    { ...snapshot, review: { ...snapshot.review, package: { size: -1 } } },
    { ...snapshot, shellVersion: "x".repeat(1024 * 1024 + 1) },
  ]) expect(() => desktopSnapshot(value)).toThrow();
});
