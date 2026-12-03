import { createHash, randomUUID } from "node:crypto";
import { type BigIntStats, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

function stagePrivate(path: string, contents: string, publish: (tmp: string) => void): void {
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, contents, { mode: 0o600, flag: "wx" });
    publish(tmp);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function writePrivate(path: string, contents: string): void {
  stagePrivate(path, contents, (tmp) => renameSync(tmp, path));
}

function fileStamp(stat: BigIntStats, digest: string): string {
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${digest}`;
}

function publishDcp(path: string, fingerprint: string, desired: string, previous?: string): void {
  const digest = hash(desired);
  stagePrivate(path, desired, (tmp) => {
    const next = fileStamp(lstatSync(tmp, { bigint: true }), digest);
    writePrivate(fingerprint, `${previous ?? ""}\n${next}`);
    renameSync(tmp, path);
    writePrivate(fingerprint, digest);
  });
}

function updateDcp(path: string, fingerprint: string, desired: string, stat: BigIntStats): void {
  if (!stat.isFile()) return;
  const current = readFileSync(path);
  const digest = hash(current);
  const stamp = fileStamp(stat, digest);
  const recorded = lstatSync(fingerprint, { throwIfNoEntry: false })?.isFile() ? readFileSync(fingerprint, "utf8") : "";
  const pending = recorded.split("\n").includes(stamp);
  if (current.equals(Buffer.from(desired))) {
    if (pending) writePrivate(fingerprint, digest);
    return;
  }
  const legacy = isLegacy(current);
  if (legacy && desired === LEGACY_TEXT) return;
  if (legacy || pending || recorded === digest) publishDcp(path, fingerprint, desired, stamp);
}

export function writeDcp(directory: string, limits: AriseConfig["contextLimits"] | undefined): void {
  if (lstatSync(join(directory, "dcp.jsonc"), { throwIfNoEntry: false }) !== undefined) return;
  const path = join(directory, "dcp.json");
  const fingerprint = join(directory, ".arise-dcp.sha256");
  const desired = renderDcp(limits);
  const stat = lstatSync(path, { throwIfNoEntry: false, bigint: true });
  if (stat === undefined) publishDcp(path, fingerprint, desired);
  else updateDcp(path, fingerprint, desired, stat);
}
