export const QUEST_SCOPE = "@quest";

const RESERVED_PREFIXES = ["retry.", "resume.", "quota.", "loops.", "wait.", "session.", "remind.", "alert."];
const RESERVED_NAMES = new Set(["pause", "hint", "rerun"]);

export function isReservedFactKey(key: string): boolean {
  return RESERVED_NAMES.has(key) || RESERVED_PREFIXES.some((p) => key.startsWith(p));
}
