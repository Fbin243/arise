import { gunzipSync } from "node:zlib";

const BLOCK = 512;
const MAX_MEMBERS = 64;

export class ArchiveError extends Error {
  constructor(
    readonly code: "bad-archive" | "missing-member" | "duplicate-member" | "too-large",
    message: string,
  ) {
    super(message);
    this.name = "ArchiveError";
  }
}

function text(block: Uint8Array, from: number, length: number): string {
  const slice = block.subarray(from, from + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end));
}

function octal(block: Uint8Array, from: number, length: number): number {
  const value = text(block, from, length).trim();
  if (value === "") return 0;
  if (!/^[0-7]+$/.test(value)) throw new ArchiveError("bad-archive", "unsupported numeric field");
  return Number.parseInt(value, 8);
}

function safeName(raw: string): string {
  const name = raw.replace(/\/+$/, "");
  if (name === "" || name.startsWith("/") || name.includes("\0") || name.includes("\\") || /^[A-Za-z]:/.test(name)) {
    throw new ArchiveError("bad-archive", `unsafe member path ${JSON.stringify(raw)}`);
  }
  if (name.split("/").some((part) => part === "..")) throw new ArchiveError("bad-archive", "member escapes the archive");
  const normalized = name
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
  if (normalized === "") throw new ArchiveError("bad-archive", "empty member path");
  return normalized;
}

function paxRecord(data: Uint8Array, at: number): { value: string; next: number } {
  const space = data.indexOf(32, at);
  const count = new TextDecoder().decode(data.subarray(at, space));
  const length = Number(count);
  if (
    space < at ||
    !/^\d+$/.test(count) ||
    !Number.isSafeInteger(length) ||
    length <= space - at + 1 ||
    at + length > data.length ||
    data[at + length - 1] !== 10
  ) {
    throw new ArchiveError("bad-archive", "invalid pax record");
  }
  return { value: new TextDecoder().decode(data.subarray(space + 1, at + length - 1)), next: at + length };
}

function paxPath(data: Uint8Array): string | undefined {
  let path: string | undefined;
  let at = 0;
  while (at < data.length) {
    const record = paxRecord(data, at);
    if (record.value.startsWith("path=")) {
      if (path !== undefined) throw new ArchiveError("bad-archive", "duplicate pax path");
      path = safeName(record.value.slice(5));
    } else if (
      !/^(mtime|atime|ctime|uid|gid|uname|gname|charset|comment|LIBARCHIVE\.creationtime|SCHILY\.fflags)=|^(LIBARCHIVE|SCHILY)\.xattr\.[^=]+=/.test(
        record.value,
      )
    ) {
      throw new ArchiveError("bad-archive", "unsupported pax attribute");
    }
    at = record.next;
  }
  return path;
}

function decompress(archive: Uint8Array, maxBytes: number): Uint8Array {
  try {
    return gunzipSync(archive, { maxOutputLength: maxBytes });
  } catch (error) {
    const tooLarge = error instanceof RangeError || (error instanceof Error && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE");
    throw new ArchiveError(
      tooLarge ? "too-large" : "bad-archive",
      tooLarge ? "the archive expands beyond the allowed size" : "the archive is not valid gzip",
    );
  }
}

interface Member {
  name: string;
  kind: string;
  data: Uint8Array;
  next: number;
}

function memberAt(bytes: Uint8Array, at: number): Member {
  const block = bytes.subarray(at, at + BLOCK);
  const size = octal(block, 124, 12);
  const next = at + BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  if (!Number.isSafeInteger(size) || next > bytes.length) throw new ArchiveError("bad-archive", "truncated archive");
  const checksum = block.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
  if (checksum !== octal(block, 148, 8)) throw new ArchiveError("bad-archive", "invalid header checksum");
  const prefix = text(block, 345, 155);
  const base = text(block, 0, 100);
  return {
    name: prefix === "" ? base : `${prefix}/${base}`,
    kind: String.fromCharCode(block[156] ?? 0),
    data: bytes.subarray(at + BLOCK, at + BLOCK + size),
    next,
  };
}

function collect(member: Member, wanted: readonly string[], found: Map<string, Uint8Array>): void {
  const name = safeName(member.name);
  if (member.kind === "5") return;
  if (member.kind !== "0" && member.kind !== "\0") throw new ArchiveError("bad-archive", `member ${name} is a link or special file`);
  if (!wanted.includes(name)) return;
  if (found.has(name)) throw new ArchiveError("duplicate-member", `${name} appears twice`);
  found.set(name, member.data.slice());
}

function scan(bytes: Uint8Array, wanted: readonly string[]): Map<string, Uint8Array> {
  const found = new Map<string, Uint8Array>();
  let pending: string | undefined;
  let at = 0;
  let members = 0;
  while (at + BLOCK <= bytes.length && !bytes.subarray(at, at + BLOCK).every((b) => b === 0)) {
    if (++members > MAX_MEMBERS) throw new ArchiveError("bad-archive", "too many members");
    const member = memberAt(bytes, at);
    at = member.next;
    if (member.kind === "x") pending = paxPath(member.data);
    else if (member.kind === "L") pending = text(member.data, 0, member.data.length);
    else {
      collect({ ...member, name: pending ?? member.name }, wanted, found);
      pending = undefined;
    }
  }
  if (pending !== undefined || bytes.length < at + 2 * BLOCK || !bytes.subarray(at).every((b) => b === 0)) {
    throw new ArchiveError("bad-archive", "missing or invalid end of archive");
  }
  return found;
}

export function extractMembers(archive: Uint8Array, wanted: readonly string[], maxBytes: number): Map<string, Uint8Array> {
  const found = scan(decompress(archive, maxBytes), wanted);
  for (const name of wanted) if (!found.has(name)) throw new ArchiveError("missing-member", `${name} is not in the archive`);
  return found;
}
