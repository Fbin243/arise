export const QUEST_SCOPE = "@quest";

const RESERVED_PREFIXES = ["retry.", "resume.", "quota.", "loops.", "wait.", "session.", "remind.", "alert."];
const RESERVED_NAMES = new Set(["pause", "hint", "rerun"]);

export class ReservedFactKeyError extends Error {
  constructor(readonly key: string) {
    super(`fact "${key}" is reserved for engine state`);
    this.name = "ReservedFactKeyError";
  }
}

function isReservedFactKey(key: string): boolean {
  return RESERVED_NAMES.has(key) || RESERVED_PREFIXES.some((p) => key.startsWith(p));
}

export function assertFactKeyAllowed(key: string): void {
  if (isReservedFactKey(key)) throw new ReservedFactKeyError(key);
}
