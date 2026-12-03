import { expect, test } from "bun:test";
import { ClaudeRuntimeError, providerFailure } from "./claude-diagnostics.js";

test("diagnostics preserve causes and endpoint statuses without exposing arbitrary error text", () => {
  const secret = new Error("Authorization: Bearer secret; auth output");
  const cause = { response: { status: 404 }, cause: secret };
  const error = new ClaudeRuntimeError("/api/credential", cause);
  expect(error.cause).toBe(cause);
  expect(error.message).toContain("/api/credential failed (HTTP 404)");
  expect(providerFailure("/api/model", error)).toBe(error.message);
  expect(providerFailure("/api/model", secret)).not.toContain("secret");
  expect(providerFailure("/api/model", { status: "secret" })).not.toContain("secret");
  expect(providerFailure("/api/model", { cause: { status: 503 } })).toContain("HTTP 503");
  const cyclic: { cause?: unknown } = {};
  cyclic.cause = cyclic;
  expect(providerFailure("/api/model", cyclic)).toContain("/api/model failed");
});
