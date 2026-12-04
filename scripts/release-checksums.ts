import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

const CHECKSUMS = "SHA256SUMS";
const DIGEST = /^[0-9a-f]{64}$/;
const ENTRY = /^([0-9a-f]{64}) {2}([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function checksumEntries(text: string): Map<string, string> {
  if (!text.endsWith("\n")) throw new Error("release checksum list is incomplete");
  const entries = new Map<string, string>();
  for (const line of text.slice(0, -1).split("\n")) {
    const [match, digest, name] = ENTRY.exec(line) ?? [];
    if (match !== line || digest === undefined || name === undefined || name === CHECKSUMS || entries.has(name)) {
      throw new Error("release checksum list has an invalid or duplicate entry");
    }
    entries.set(name, digest);
  }
  return entries;
}

async function digestFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function verifyReleaseChecksums(dir: string, expected: string): Promise<void> {
  if (expected.length !== 64 || !DIGEST.test(expected)) throw new Error("release checksum list digest is required");
  const list = join(dir, CHECKSUMS);
  if (!lstatSync(list).isFile()) throw new Error("release checksum list must be a regular file");
  const bytes = await Bun.file(list).bytes();
  if (createHash("sha256").update(bytes).digest("hex") !== expected) throw new Error("release checksum list digest mismatch");
  const entries = checksumEntries(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  const assets = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.name !== CHECKSUMS);
  if (entries.size !== assets.length || assets.some((entry) => !entry.isFile() || !entries.has(entry.name))) {
    throw new Error("release checksum inventory does not match staged assets");
  }
  for (const [name, digest] of entries) {
    if ((await digestFile(join(dir, name))) !== digest) throw new Error(`release asset digest mismatch: ${name}`);
  }
}

if (import.meta.main) {
  const [dir, digest] = process.argv.slice(2);
  if (dir === undefined || digest === undefined || process.argv.length !== 4) {
    throw new Error("usage: bun scripts/release-checksums.ts <release-dir> <checksum-list-digest>");
  }
  await verifyReleaseChecksums(dir, digest);
}
