import { existsSync } from "node:fs";
import { join } from "node:path";
import { type LoadedPack, tierRank } from "./discover.js";
import { PackError } from "./tree.js";

const REF = /^(?:[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:)?[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface GuardrailEntry {
  path: string;
  origin: string;
}

function fileAt(root: string, short: string): string | undefined {
  return [".yaml", ".yml"].map((ext) => join(root, "guardrails", `${short}${ext}`)).find(existsSync);
}

export function guardrailEntry(
  packs: readonly LoadedPack[],
  home: string | null,
  project: string | null,
  id: string,
): GuardrailEntry | undefined {
  if (!REF.test(id)) throw new PackError(`invalid guardrail id ${id}`);
  const colon = id.indexOf(":");
  const short = id.slice(colon + 1);
  const candidates = packs.flatMap((pack) => {
    if (!pack.enabled || (colon >= 0 && id.slice(0, colon) !== pack.id)) return [];
    const path = fileAt(pack.dir, short);
    return path === undefined ? [] : [{ path, origin: pack.origin, id: `${pack.id}:${short}`, rank: tierRank(pack.tier) }];
  });
  if (colon >= 0 && candidates.length === 0) return undefined;
  for (const [root, origin] of [
    [project === null ? null : join(project, ".arise"), "project"],
    [home, "user"],
  ] as const) {
    const path = root === null ? undefined : fileAt(root, short);
    if (path !== undefined) return { path, origin };
  }
  const highest = Math.max(...candidates.map((candidate) => candidate.rank));
  const best = candidates.filter((candidate) => candidate.rank === highest);
  if (best.length > 1) {
    throw new PackError(
      `guardrail ${id} is ambiguous between ${best
        .map((candidate) => candidate.id)
        .sort()
        .join(", ")}; use a full id`,
    );
  }
  return best[0];
}
