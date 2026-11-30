import { existsSync, readdirSync } from "node:fs";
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

export interface GuardrailListing {
  id: string;
  short: string;
  path: string;
  origin: string;
  shadowedBy: string | null;
}

const FILE = /^([A-Za-z0-9][A-Za-z0-9._-]*)\.ya?ml$/;

function shortNames(root: string): { short: string; path: string }[] {
  const dir = join(root, "guardrails");
  if (!existsSync(dir)) return [];
  const seen = new Set<string>();
  const out: { short: string; path: string }[] = [];
  for (const file of readdirSync(dir).sort()) {
    const short = FILE.exec(file)?.[1];
    if (short === undefined || seen.has(short)) continue;
    seen.add(short);
    const path = fileAt(root, short);
    if (path !== undefined) out.push({ short, path });
  }
  return out;
}

function ownListings(home: string | null, project: string | null): GuardrailListing[] {
  const items: GuardrailListing[] = [];
  const own = new Map<string, string>();
  for (const [root, origin] of [
    [project === null ? null : join(project, ".arise"), "project"],
    [home, "user"],
  ] as const) {
    if (root === null) continue;
    for (const { short, path } of shortNames(root)) {
      items.push({ id: short, short, path, origin, shadowedBy: own.get(short) ?? null });
      if (!own.has(short)) own.set(short, origin);
    }
  }
  return items;
}

export function listGuardrails(packs: readonly LoadedPack[], home: string | null, project: string | null): GuardrailListing[] {
  const items = ownListings(home, project);
  const own = new Map<string, string>();
  for (const item of items) if (!own.has(item.short)) own.set(item.short, item.origin);
  for (const pack of packs) {
    if (!pack.enabled) continue;
    for (const { short, path } of shortNames(pack.dir)) {
      items.push({ id: `${pack.id}:${short}`, short, path, origin: pack.origin, shadowedBy: own.get(short) ?? null });
    }
  }
  return items;
}
