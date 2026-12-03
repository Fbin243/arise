import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { AriseConfig } from "@arise/core";

const LEGACY_DCP = {
  enabled: true,
  autoUpdate: false,
  compress: {
    permission: "allow",
    maxContextLimit: 100000,
    minContextLimit: 100000,
    summaryBuffer: false,
    nudgeFrequency: 1,
    nudgeForce: "strong",
  },
};
const LEGACY_TEXT = JSON.stringify(LEGACY_DCP);

function renderDcp(limits: AriseConfig["contextLimits"] | undefined): string {
  if (limits === undefined) return LEGACY_TEXT;
  const models = Object.entries(limits.byModel).sort(([a], [b]) => Number(a > b) - Number(a < b));
  return JSON.stringify({
    ...LEGACY_DCP,
    compress: {
      ...LEGACY_DCP.compress,
      maxContextLimit: limits.default.max,
      minContextLimit: limits.default.min,
      ...(models.length === 0
        ? {}
        : {
            modelMaxLimits: Object.fromEntries(models.map(([id, bounds]) => [id, bounds.max])),
            modelMinLimits: Object.fromEntries(models.map(([id, bounds]) => [id, bounds.min])),
          }),
    },
  });
}

function hash(contents: string | Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

function isLegacy(contents: Buffer): boolean {
  try {
    const json: unknown = JSON.parse(contents.toString("utf8"));
    return isDeepStrictEqual(json, LEGACY_DCP);
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

function writePrivate(path: string, contents: string): void {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, contents, { mode: 0o600, flag: "wx" });
  try {
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function shouldReplace(path: string, fingerprint: string, desired: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return true;
  if (!stat.isFile()) return false;
  const current = readFileSync(path);
  if (current.equals(Buffer.from(desired))) return false;
  if (isLegacy(current)) return desired !== LEGACY_TEXT;
  if (!lstatSync(fingerprint, { throwIfNoEntry: false })?.isFile()) return false;
  return hash(current) === readFileSync(fingerprint, "utf8");
}

export function writeDcp(directory: string, limits: AriseConfig["contextLimits"] | undefined): void {
  if (lstatSync(join(directory, "dcp.jsonc"), { throwIfNoEntry: false }) !== undefined) return;
  const path = join(directory, "dcp.json");
  const fingerprint = join(directory, ".arise-dcp.sha256");
  const desired = renderDcp(limits);
  if (!shouldReplace(path, fingerprint, desired)) return;
  writePrivate(path, desired);
  writePrivate(fingerprint, hash(desired));
}
