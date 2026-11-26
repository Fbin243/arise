import { expect, test } from "bun:test";
import { parseClaudeUsage } from "./profile-usage-claude.js";

test("Claude quota preserves session, weekly and model-specific windows without inventing resets", () => {
  const usage = parseClaudeUsage(
    {
      five_hour: { utilization: 20, resets_at: "2026-11-27T10:00:00Z" },
      seven_day: { utilization: 70, resets_at: "2026-12-01T10:00:00Z" },
      seven_day_opus: { utilization: 100, resets_at: "invalid" },
      seven_day_sonnet: { utilization: 10 },
      seven_day_oauth_apps: { utilization: 15 },
      extra_usage: { is_enabled: true, utilization: 34 },
    },
    100,
  );
  expect(usage.status).toBe("available");
  expect(usage.windows).toHaveLength(6);
  expect(usage.windows[0]).toEqual({
    name: "5-hour",
    usedPercent: 20,
    periodSeconds: 18_000,
    resetsAt: Date.parse("2026-11-27T10:00:00Z"),
  });
  expect(usage.windows[1]).toMatchObject({ name: "Weekly", usedPercent: 70, periodSeconds: 604_800 });
  expect(usage.windows[2]).toMatchObject({ scope: "seven_day_opus", usedPercent: 100 });
  expect(usage.windows[2]?.resetsAt).toBeUndefined();
  expect(usage.windows[5]).toEqual({ name: "Monthly extra usage", usedPercent: 34, scope: "Extra usage" });
});

test("Claude global exhaustion excludes scoped limits and expired windows", () => {
  expect(parseClaudeUsage({ seven_day: { utilization: 100 } }, 100).status).toBe("exhausted");
  expect(parseClaudeUsage({ five_hour: { utilization: 100, resets_at: "2020-01-01T00:00:00Z" } }, Date.now()).status).toBe("available");
  expect(parseClaudeUsage({ extra_usage: { is_enabled: false, utilization: 10 } }, 100).status).toBe("unavailable");
  for (const utilization of [-1, 101, Number.NaN, "30", null]) {
    expect(parseClaudeUsage({ five_hour: { utilization } }, 100).status).toBe("unavailable");
  }
  expect(parseClaudeUsage(null, 100).windows).toEqual([]);
});
