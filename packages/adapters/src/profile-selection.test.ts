import { expect, test } from "bun:test";
import type { ProfileUsage, ProfileUsageWindow, ProviderProfile } from "@arise/sdk/ports";
import { selectProfile } from "./profile-selection.js";

const now = 1_000_000;

function window(usedPercent: number, resetsAt?: number, scope?: string): ProfileUsageWindow {
  return {
    name: "Quota",
    usedPercent,
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...(scope === undefined ? {} : { scope }),
  };
}

function profile(id: string, windows: ProfileUsageWindow[], status: ProfileUsage["status"] = "available"): ProviderProfile {
  return {
    id,
    provider: "openai",
    label: id,
    method: "oauth",
    active: false,
    needsAuth: false,
    usage: { status, windows, checkedAt: now },
  };
}

test("the nearest future shared reset outranks greater remaining quota", () => {
  const later = profile("later", [window(10, now + 2000)]);
  const sooner = profile("sooner", [window(90, now + 1000)]);
  expect(selectProfile([later, sooner], now)?.id).toBe("sooner");
  expect(selectProfile([sooner, later], now)?.id).toBe("sooner");
});

test("equal resets prefer greatest remaining quota rather than greatest usage", () => {
  const low = profile("low", [window(90, now + 1000)]);
  const high = profile("high", [window(20, now + 1000)]);
  expect(selectProfile([low, high], now)?.id).toBe("high");
  expect(selectProfile([high, low], now)?.id).toBe("high");
});

test("remaining quota is the minimum across all shared windows, not the average or maximum", () => {
  const constrained = profile("constrained", [window(0, now + 1000), window(95, now + 1000)]);
  const balanced = profile("balanced", [window(60, now + 1000), window(70, now + 1000)]);
  expect(selectProfile([constrained, balanced], now)?.id).toBe("balanced");
});

test("equal nearest resets use minimum remaining even when more used windows reset later", () => {
  const less = profile("less", [window(10, now + 500), window(90, now + 5000)]);
  const more = profile("more", [window(50, now + 500), window(60, now + 9000)]);
  expect(selectProfile([less, more], now)?.id).toBe("more");
  expect(selectProfile([more, less], now)?.id).toBe("more");
});

test("the nearest 5-hour reset wins even when a weekly window has less remaining quota", () => {
  const mixed = profile("mixed", [
    { ...window(10, now + 500), name: "5-hour" },
    { ...window(90, now + 5000), name: "Weekly" },
  ]);
  const later = profile("later", [window(20, now + 1000)]);
  expect(selectProfile([later, mixed], now)?.id).toBe("mixed");
  expect(selectProfile([mixed, later], now)?.id).toBe("mixed");
});

test("equally used windows still rank by their nearest reset rather than their latest", () => {
  const tied = profile("tied", [window(80, now + 500), window(80, now + 5000)]);
  const later = profile("later", [window(10, now + 1000)]);
  expect(selectProfile([later, tied], now)?.id).toBe("tied");
  expect(selectProfile([tied, later], now)?.id).toBe("tied");
});

test("unknown, scoped-only and empty usage cannot outrank measured shared quota", () => {
  const known = profile("known", [window(99, now + 5000)]);
  const unknown = [
    profile("unavailable", [window(0, now + 500)], "unavailable"),
    profile("empty", []),
    profile("scoped", [window(0, now + 500, "seven_day_opus")]),
  ];
  expect(selectProfile([...unknown, known], now)?.id).toBe("known");
  expect(selectProfile(unknown, now)?.id).toBe("unavailable");
});

test("missing resets rank behind known future resets, without inventing zero remaining quota", () => {
  const missing = profile("missing", [window(10)]);
  const future = profile("future", [window(99, now + 5000)]);
  expect(selectProfile([missing, future], now)?.id).toBe("future");
  expect(selectProfile([profile("less", [window(80)]), missing], now)?.id).toBe("missing");
  expect(selectProfile([profile("unknown", [], "unavailable"), missing], now)?.id).toBe("missing");
});

test("a missing reset cannot hide a nearer known reset even on a more used window", () => {
  const later = profile("later", [window(10, now + 5000)]);
  for (const used of [80, 90]) {
    const mixed = profile("mixed", [window(80, now + 500), window(used)]);
    expect(selectProfile([later, mixed], now)?.id).toBe("mixed");
    expect(selectProfile([mixed, later], now)?.id).toBe("mixed");
  }
});

test("elapsed and invalid reset data are unknown, not fresh available quota", () => {
  const known = profile("known", [window(99, now + 5000)]);
  for (const reset of [now - 1, now, Number.NaN, Number.POSITIVE_INFINITY]) {
    const elapsed = profile("elapsed", [window(0, reset)]);
    expect(selectProfile([elapsed, known], now)?.id).toBe("known");
    expect(selectProfile([elapsed], now)?.id).toBe("elapsed");
  }
});

test("elapsed and invalid resets cannot hide another future reset or replenish remaining quota", () => {
  const later = profile("later", [window(0, now + 5000)]);
  const tied = profile("tied", [window(50, now + 500)]);
  for (const reset of [now - 1, now, Number.NaN, Number.POSITIVE_INFINITY]) {
    const mixed = profile("mixed", [window(90, reset), window(10, now + 500)]);
    expect(selectProfile([later, mixed], now)?.id).toBe("mixed");
    expect(selectProfile([mixed, tied], now)?.id).toBe("tied");
  }
});

test("invalid percentages are unknown rather than interpreted as zero usage", () => {
  const known = profile("known", [window(99, now + 5000)]);
  for (const used of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const invalid = profile("invalid", [window(used, now + 500)]);
    expect(selectProfile([invalid, known], now)?.id).toBe("known");
  }
});

test("scoped model, review and extra-usage windows do not distort shared quota ranking", () => {
  const shared = profile("shared", [
    window(50, now + 1000),
    window(100, now + 5000, "seven_day_opus"),
    window(0, now + 100, "Code review"),
    window(100, undefined, "Extra usage"),
  ]);
  const other = profile("other", [window(60, now + 1000)]);
  expect(selectProfile([other, shared], now)?.id).toBe("shared");
});

test("explicit exhaustion stays blocked even after a reported reset has elapsed", () => {
  const exhausted = profile("exhausted", [window(0, now - 1)], "exhausted");
  expect(selectProfile([exhausted], now)).toBeUndefined();
});

test("any exhausted shared window excludes a candidate regardless of top-level status", () => {
  for (const reset of [undefined, now + 1000]) {
    const exhausted = profile("exhausted", [window(0, now + 100), window(100, reset)]);
    expect(selectProfile([exhausted], now)).toBeUndefined();
  }
  const elapsed = profile("elapsed", [window(100, now - 1)]);
  const known = profile("known", [window(99, now + 5000)]);
  expect(selectProfile([elapsed, known], now)?.id).toBe("known");
});

test("active and unauthenticated candidates are excluded and ties preserve input order", () => {
  const first = profile("first", [window(50, now + 1000)]);
  const second = profile("second", [window(50, now + 1000)]);
  const active = { ...profile("active", [window(0, now + 500)]), active: true };
  const needsAuth = { ...profile("auth", [window(0, now + 500)]), needsAuth: true };
  expect(selectProfile([active, needsAuth, first, second], now)?.id).toBe("first");
  expect(selectProfile([second, first], now)?.id).toBe("second");
  expect(selectProfile([active, needsAuth], now)).toBeUndefined();
  expect(selectProfile([], now)).toBeUndefined();
});
