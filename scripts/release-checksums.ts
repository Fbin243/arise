import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, lstatSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CHECKSUMS = "SHA256SUMS";
const DIGEST = /^[0-9a-f]{64}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isAssetName(name: string): boolean {
  return name !== CHECKSUMS && NAME.exec(name)?.[0] === name;
}

function checksumEntries(text: string): Map<string, string> {
  if (!text.endsWith("\n")) throw new Error("release checksum list is incomplete");
  const entries = new Map<string, string>();
  for (const line of text.slice(0, -1).split("\n")) {
    const digest = line.slice(0, 64);
    const name = line.slice(66);
    if (!DIGEST.test(digest) || line.slice(64, 66) !== "  " || !isAssetName(name) || entries.has(name)) {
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

async function writeReleaseChecksums(dir: string, output: string): Promise<void> {
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.length === 0 || entries.some((entry) => !entry.isFile() || !isAssetName(entry.name))) {
    throw new Error("release checksum creation requires a clean directory of release assets");
  }
  const lines: string[] = [];
  for (const name of entries.map((entry) => entry.name).sort()) {
    lines.push(`${await digestFile(join(dir, name))}  ${name}\n`);
  }
  const text = lines.join("");
  writeFileSync(join(dir, CHECKSUMS), text, { flag: "wx" });
  appendFileSync(output, `digest=${createHash("sha256").update(text).digest("hex")}\n`);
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
  const [command, dir, digest, ...extra] = process.argv.slice(2);
  if (command === "create" && dir !== undefined && digest === undefined) {
    const output = Bun.env["GITHUB_OUTPUT"];
    if (!output) throw new Error("GITHUB_OUTPUT is required");
    await writeReleaseChecksums(dir, output);
  } else if (command === "verify" && dir !== undefined && digest !== undefined && extra.length === 0) {
    await verifyReleaseChecksums(dir, digest);
  } else {
    throw new Error("usage: bun scripts/release-checksums.ts create <release-dir> | verify <release-dir> <checksum-list-digest>");
  }
}
