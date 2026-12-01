import { createHash } from "node:crypto";

export const SOURCE_BUILD = "source";

export function computeBuildId(version: string, assetsHash: string): string {
  return createHash("sha256").update(`arise-build:${version}:${assetsHash}`).digest("hex").slice(0, 16);
}
