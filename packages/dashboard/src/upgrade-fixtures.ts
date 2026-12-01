import type { api } from "./api";
import type { UpgradeCheck, UpgradeInspection, UpgradeOperation } from "./upgrade-api";

export function checkFixture(overrides: Partial<UpgradeCheck> = {}): UpgradeCheck {
  return {
    channel: "stable", current: { version: "1.0.0", buildId: "old" }, installation: identityFixture().installation,
    availability: "unknown", updateAvailable: false, latest: null, checkedAt: null, stale: false,
    throttled: false, reason: null, ...overrides,
  };
}

export function operationFixture(overrides: Partial<UpgradeOperation> = {}): UpgradeOperation {
  return {
    id: "operation-fixture", display: "draining", state: "draining", outcome: null, error: null,
    warnings: [], seq: 1, target: { version: "1.1.0", buildId: "build-new" }, guidance: null, ...overrides,
  };
}

export function identityFixture(): Awaited<ReturnType<typeof api.version>> {
  return {
    productVersion: "1.1.0", buildId: "build-new", assetsHash: "assets-new", apiVersion: 1,
    configVersion: 1, schemaIndex: 1, bootId: "boot-new", upgradeProtocolVersion: 1,
    installation: { kind: "standalone-binary", canApply: true, reason: "supported", destination: "/fixture/arise", manual: null },
  };
}

export function reviewFixture(overrides: Partial<UpgradeInspection> = {}): UpgradeInspection {
  return {
    token: "review-secret", expiresAt: Date.now() + 60_000, digest: "review-digest", channel: "stable",
    current: { version: "1.0.0", buildId: "build-old", destination: "/fixture/arise" },
    target: { version: "1.1.0", tag: "v1.1.0", notesUrl: "https://example.test/release", asset: "archive", size: 100, buildId: "build-new" },
    verification: { signed: true, keyId: "fixture" }, noop: false, canApply: true, blockers: [], warnings: [],
    packs: { blockers: 0, warnings: 0 },
    drain: { active: { running: 1, queued: 2, jobs: 3 }, deadlineMs: 300_000, note: "Wait for active work" },
    backup: { estimateBytes: 100, freeBytes: 1000, scope: "Whole home", retention: "Two snapshots" },
    rollback: "Automatic rollback only before committed", ...overrides,
  };
}
