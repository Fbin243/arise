import { expect, test } from "bun:test";
import { ApiError } from "@arise/client";
import { appendProgress, authFailure, cancellable, checkText, confirmable, reconnectDelay, reloadReady } from "./upgrade-model";
import { checkFixture, identityFixture, operationFixture, reviewFixture } from "./upgrade-fixtures";
import { versionDisplay } from "./version-model";

test("version is unavailable until read and last-known is explicitly stale", () => {
  expect(versionDisplay(undefined, false).text).toBe("Version unavailable");
  expect(versionDisplay("1.0.0", false).text).toBe("v1.0.0");
  expect(versionDisplay("1.0.0", true).tone).toBe("stale");
});

test("unknown and stale catalog responses never claim latest", () => {
  expect(checkText(undefined)).toBe("Not checked yet");
  expect(checkText(checkFixture({ stale: true }))).toContain("stale");
  expect(checkText(checkFixture())).toBe("Updates unknown");
});

test("only valid signed unexpired unblocked non-noop review is confirmable", () => {
  const review = reviewFixture();
  expect(confirmable(review, Date.now())).toBe(true);
  for (const patch of [
    { noop: true }, { token: null }, { target: null }, { canApply: false }, { expiresAt: 0 },
    { expiresAt: null }, { verification: { signed: false, keyId: null } },
    { blockers: [{ code: "blocked", message: "Blocked" }] }, { packs: { blockers: 1, warnings: 0 } },
  ]) expect(confirmable(reviewFixture(patch), Date.now())).toBe(false);
});

test("reload requires committed state plus exact version and build identity", () => {
  const operation = operationFixture({ state: "committed", outcome: "committed" });
  expect(reloadReady(operation, identityFixture())).toBe(true);
  expect(reloadReady({ ...operation, state: "validating" }, identityFixture())).toBe(false);
  expect(reloadReady({ ...operation, target: null }, identityFixture())).toBe(false);
  expect(reloadReady({ ...operation, outcome: "rolled-back" }, identityFixture())).toBe(false);
  expect(reloadReady(operation, { ...identityFixture(), buildId: "wrong" })).toBe(false);
  expect(reloadReady(operation, { ...identityFixture(), productVersion: "wrong" })).toBe(false);
  expect(reloadReady({ ...operation, warnings: ["held in maintenance"] }, identityFixture())).toBe(false);
});

test("progress preserves order and retention; cancellation respects stop boundary", () => {
  const records = [{ seq: 2, text: "two" }];
  expect(appendProgress(records, { seq: 1, text: "old" })).toEqual(records);
  expect(cancellable(operationFixture())).toBe(true);
  expect(cancellable(operationFixture({ state: "stopped" }))).toBe(false);
  expect(cancellable(operationFixture({ outcome: "aborted" }))).toBe(false);
  expect(authFailure(new ApiError("login", 401))).toBe(true);
  expect(authFailure(new ApiError("login", 403))).toBe(true);
  expect(authFailure(new Error("network"))).toBe(false);
  expect(reconnectDelay(100, 1)).toBe(10_000);
});
