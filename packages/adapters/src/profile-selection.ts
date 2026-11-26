import type { ProfileUsage, ProviderProfile } from "@arise/sdk/ports";

interface QuotaRank {
  reset: number;
  remaining: number;
}

function quotaRank(usage: ProfileUsage, now: number): QuotaRank | undefined {
  const windows = usage.windows.filter((window) => window.scope === undefined);
  if (usage.status !== "available" || windows.length === 0) return undefined;
  if (windows.some((window) => !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent >= 100))
    return undefined;
  const used = Math.max(...windows.map((window) => window.usedPercent));
  const resets = windows.flatMap((window) =>
    window.resetsAt !== undefined && Number.isFinite(window.resetsAt) && window.resetsAt > now ? [window.resetsAt] : [],
  );
  const reset = Math.min(Number.POSITIVE_INFINITY, ...resets);
  return { reset, remaining: 100 - used };
}

function blocked(usage: ProfileUsage, now: number): boolean {
  return (
    usage.status === "exhausted" ||
    usage.windows.some(
      (window) => window.scope === undefined && window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now),
    )
  );
}

function precedes(rank: QuotaRank | undefined, current: QuotaRank | undefined): boolean {
  if (rank === undefined) return false;
  if (current === undefined) return true;
  return rank.reset < current.reset || (rank.reset === current.reset && rank.remaining > current.remaining);
}

export function selectProfile(profiles: ProviderProfile[], now: number): ProviderProfile | undefined {
  let selected: ProviderProfile | undefined;
  let best: QuotaRank | undefined;
  for (const profile of profiles) {
    if (profile.active || profile.needsAuth || blocked(profile.usage, now)) continue;
    const rank = quotaRank(profile.usage, now);
    if (selected === undefined || precedes(rank, best)) {
      selected = profile;
      best = rank;
    }
  }
  return selected;
}
