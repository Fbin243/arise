import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const MAX_ARCHIVE = 1024 * 1024;
const MAX_JSON = 64 * 1024;

export function archiveProof(bytes: Uint8Array, expectedDigest: string): unknown {
  if (bytes.byteLength > MAX_ARCHIVE || !/^sha256:[a-f0-9]{64}$/.test(expectedDigest)) throw new Error("invalid artifact bounds or digest");
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  if (digest !== expectedDigest) throw new Error("artifact digest mismatch");
  const data = Buffer.from(bytes);
  const end = data.length - 22;
  if (end < 0 || data.readUInt32LE(end) !== 0x06054b50 || data.readUInt16LE(end + 20) !== 0) throw new Error("invalid ZIP end record");
  if (data.readUInt32LE(end + 4) !== 0 || data.readUInt16LE(end + 8) !== 1 || data.readUInt16LE(end + 10) !== 1) {
    throw new Error("expected one single-disk proof entry");
  }
  const central = data.readUInt32LE(end + 16);
  if (central + data.readUInt32LE(end + 12) !== end || central + 46 > end || data.readUInt32LE(central) !== 0x02014b50) {
    throw new Error("invalid ZIP directory");
  }
  return entryProof(data, central);
}

function entryProof(data: Buffer, central: number): unknown {
  const flags = data.readUInt16LE(central + 8);
  const method = data.readUInt16LE(central + 10);
  const compressed = data.readUInt32LE(central + 20);
  const size = data.readUInt32LE(central + 24);
  const nameLength = data.readUInt16LE(central + 28);
  const local = data.readUInt32LE(central + 42);
  const name = data.subarray(central + 46, central + 46 + nameLength).toString("utf8");
  const directoryEnd = central + 46 + nameLength + data.readUInt16LE(central + 30) + data.readUInt16LE(central + 32);
  if (directoryEnd !== data.length - 22 || data.readUInt16LE(central + 34) !== 0) throw new Error("invalid single-entry directory");
  if ((flags & 1) !== 0 || name !== "proof.json" || size > MAX_JSON || compressed > MAX_ARCHIVE) throw new Error("invalid proof entry");
  if (local + 30 > central || data.readUInt32LE(local) !== 0x04034b50 || data.readUInt16LE(local + 8) !== method) {
    throw new Error("invalid ZIP local entry");
  }
  const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
  const localName = data.subarray(local + 30, local + 30 + data.readUInt16LE(local + 26)).toString("utf8");
  if (localName !== name || data.readUInt16LE(local + 6) !== flags) throw new Error("ZIP entry identity mismatch");
  if (start + compressed > central || start < local + 30) throw new Error("truncated ZIP entry");
  const encoded = data.subarray(start, start + compressed);
  let decoded: Buffer;
  if (method === 0) decoded = encoded;
  else if (method === 8) decoded = inflateRawSync(encoded, { maxOutputLength: MAX_JSON });
  else throw new Error("unsupported ZIP compression");
  if (decoded.length !== size || decoded.length > MAX_JSON) throw new Error("invalid uncompressed proof size");
  return JSON.parse(decoded.toString("utf8"));
}
