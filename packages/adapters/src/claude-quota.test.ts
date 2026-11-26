import { expect, test } from "bun:test";
import { claudeQuota } from "./claude-quota.js";
import { isQuotaError } from "./provider-profiles.js";

test("native subscription exhaustion is recognized without pretending transient rates or arbitrary errors are quota", () => {
  for (const message of [
    "Claude Code subscription limit reached.",
    "Claude Code subscription limit reached (five hour). Resets at 2030-01-01T00:00:00.000Z.",
    "You've hit your limit · resets 12am (UTC)",
  ])
    expect(isQuotaError(claudeQuota({ message }))).toBe(true);
  for (const message of [
    "Anthropic is overloaded (529). Claude Code exhausted its retries.",
    "Too many requests",
    "quota exceeded",
    "An instruction mentions Claude Code subscription limit reached.",
    "You've hit your limit",
  ])
    expect(isQuotaError(claudeQuota({ message }))).toBe(false);
  const explicit = { message: "Claude Code subscription limit reached.", status: 401 };
  expect(claudeQuota(explicit)).toBe(explicit);
  expect(
    claudeQuota({ message: "Claude Code subscription limit reached. Resets at 2030-01-01T00:00:00.000Z." }).retryAfterMs,
  ).toBeGreaterThan(0);
});
