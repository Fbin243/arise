import { expect, test } from "bun:test";
import { hmacSha256, verifySignature } from "./signature.js";

const raw = '{"a":1}';

test("accepts the none scheme without a secret and rejects other schemes without one", () => {
  expect(verifySignature({ scheme: "none", secret: undefined, raw, headers: {} })).toBe(true);
  expect(verifySignature({ scheme: "github", secret: undefined, raw, headers: {} })).toBe(false);
  expect(verifySignature({ scheme: "github", secret: "", raw, headers: {} })).toBe(false);
});

test("verifies github, gitlab and generic signatures", () => {
  const sig = hmacSha256("s", raw);
  expect(verifySignature({ scheme: "github", secret: "s", raw, headers: { "x-hub-signature-256": `sha256=${sig}` } })).toBe(true);
  expect(verifySignature({ scheme: "github", secret: "s", raw, headers: { "x-hub-signature-256": "sha256=bad" } })).toBe(false);
  expect(verifySignature({ scheme: "github", secret: "s", raw, headers: {} })).toBe(false);
  expect(verifySignature({ scheme: "gitlab", secret: "s", raw, headers: { "x-gitlab-token": "s" } })).toBe(true);
  expect(verifySignature({ scheme: "gitlab", secret: "s", raw, headers: {} })).toBe(false);
  expect(verifySignature({ scheme: "gitlab", secret: "s", raw, headers: { "x-my-token": "s" }, header: "X-My-Token" })).toBe(true);
  expect(verifySignature({ scheme: "gitlab", secret: "s", raw, headers: { "x-gitlab-token": "s" }, header: "x-my-token" })).toBe(false);
  expect(verifySignature({ scheme: "generic", secret: "s", raw, headers: { "x-signature": sig } })).toBe(true);
  expect(verifySignature({ scheme: "generic", secret: "s", raw, header: "X-Sig", prefix: "v1=", headers: { "x-sig": `v1=${sig}` } })).toBe(
    true,
  );
  expect(verifySignature({ scheme: "generic", secret: "s", raw, headers: { "x-signature": "nope" } })).toBe(false);
});
