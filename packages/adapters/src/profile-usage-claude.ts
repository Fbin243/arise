import type { ProfileUsage, ProfileUsageWindow } from "@arise/sdk/ports";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function windowOf(name: string, value: unknown, periodSeconds?: number): ProfileUsageWindow | undefined {
  const data = record(value);
  const percent = data?.["utilization"];
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return undefined;
  const reset = data?.["resets_at"];
  const time = typeof reset === "string" ? Date.parse(reset) : Number.NaN;
  return {
    name,
    usedPercent: percent,
    ...(periodSeconds === undefined ? {} : { periodSeconds }),
    ...(Number.isFinite(time) ? { resetsAt: time } : {}),
  };
}

export function parseClaudeUsage(value: unknown, now: number): ProfileUsage {
  const data = record(value);
  const definitions: [string, string, number][] = [
    ["five_hour", "5-hour", 18_000],
    ["seven_day", "Weekly", 604_800],
    ["seven_day_opus", "Weekly · Opus", 604_800],
    ["seven_day_sonnet", "Weekly · Sonnet", 604_800],
    ["seven_day_oauth_apps", "Weekly · OAuth apps", 604_800],
  ];
  const windows = definitions.flatMap(([key, name, duration]) => {
    const window = windowOf(name, data?.[key], duration);
    if (!window) return [];
    return [{ ...window, ...(key === "five_hour" || key === "seven_day" ? {} : { scope: key }) }];
  });
  const extra = record(data?.["extra_usage"]);
  if (extra?.["is_enabled"] === true) {
    const window = windowOf("Monthly extra usage", extra);
    if (window) windows.push({ ...window, scope: "Extra usage" });
  }
  const exhausted = windows.some(
    (window) => window.scope === undefined && window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now),
  );
  if (windows.length === 0)
    return { status: "unavailable", windows: [], checkedAt: now, message: "Provider did not report quota windows." };
  return { status: exhausted ? "exhausted" : "available", windows, checkedAt: now };
}
