export type Raw = Record<string, unknown>;

export interface Normalized {
  raw: Raw;
  notes: string[];
}

export const MIGRATE_HINT = "run `arise migrate-config` to rewrite it";

export class Unsupported extends Error {
  constructor(
    message: string,
    readonly path: Array<string | number> = [],
  ) {
    super(message);
  }
}

export function isRaw(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function rawList(v: unknown): Raw[] {
  return Array.isArray(v) ? v.filter(isRaw) : [];
}

export function omit(raw: Raw, keys: readonly string[]): Raw {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !keys.includes(k)));
}

export function renamed(raw: Raw, from: string, to: string): Raw {
  if (!(from in raw)) return raw;
  const { [from]: value, ...rest } = raw;
  return to in rest ? rest : { ...rest, [to]: value };
}

export function renameKeys(raw: Raw, renames: Record<string, string>, where: string, notes: string[]): Raw {
  let next = raw;
  for (const [from, to] of Object.entries(renames)) {
    if (!(from in next)) continue;
    next = renamed(next, from, to);
    notes.push(`${where}: ${from} is deprecated, use ${to} (${MIGRATE_HINT})`);
  }
  return next;
}

function millisText(ms: number): string {
  const whole = Math.max(1, Math.round(ms));
  if (whole % 60_000 === 0) return `${String(whole / 60_000)}m`;
  if (whole % 1000 === 0) return `${String(whole / 1000)}s`;
  return `${String(whole)}ms`;
}

export function minutesText(minutes: number): string {
  return minutes === 0 ? "0m" : millisText(minutes * 60_000);
}

export function secondsText(seconds: number): string {
  return seconds === 0 ? "0s" : millisText(seconds * 1000);
}

export function isPlainName(text: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text);
}

export function stepRef(id: string): string {
  return isPlainName(id) ? `steps.${id}` : `steps['${id}']`;
}
