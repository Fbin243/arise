export function jobBackoffMs(attempts: number, random: () => number = Math.random): number {
  const caps = [1, 2, 4, 8, 16, 32];
  const idx = Math.min(Math.max(attempts, 1), caps.length) - 1;
  const base = (caps[idx] ?? 32) * 1000;
  return Math.round(base * (0.8 + 0.4 * random()));
}
