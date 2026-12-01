import { expect, test } from "bun:test";
import { archiveProof, MAX_ARCHIVE } from "./ci-proof-archive.js";
import { hash, zipProof } from "./ci-proof-fixture.js";

test("native artifact ZIP payload is digest verified and only decoded as bounded JSON data", () => {
  for (const compressed of [false, true]) {
    const bytes = zipProof({ version: 1 }, { compressed });
    expect(archiveProof(bytes, `sha256:${hash(bytes)}`)).toEqual({ version: 1 });
    expect(() => archiveProof(bytes, `sha256:${"0".repeat(64)}`)).toThrow("digest mismatch");
  }
});

test("streamed artifact entries support data descriptors without trusting unset local sizes", () => {
  const bytes = zipProof({ version: 1 }, { compressed: true });
  const end = bytes.length - 22;
  const central = bytes.readUInt32LE(end + 16);
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x08074b50);
  descriptor.writeUInt32LE(bytes.readUInt32LE(central + 20), 8);
  descriptor.writeUInt32LE(bytes.readUInt32LE(central + 24), 12);
  const streamed = Buffer.concat([bytes.subarray(0, central), descriptor, bytes.subarray(central)]);
  streamed.writeUInt16LE(8, 6);
  streamed.writeUInt32LE(0, 18);
  streamed.writeUInt32LE(0, 22);
  streamed.writeUInt16LE(8, central + descriptor.length + 8);
  streamed.writeUInt32LE(central + descriptor.length, streamed.length - 6);
  expect(archiveProof(streamed, `sha256:${hash(streamed)}`)).toEqual({ version: 1 });
  streamed.writeUInt16LE(0, 6);
  expect(() => archiveProof(streamed, `sha256:${hash(streamed)}`)).toThrow("identity mismatch");
});

test("missing, malformed, multi-entry, traversal, truncated and oversized proof archives fail closed", () => {
  const valid = zipProof({ version: 1 });
  const multi = Buffer.from(valid);
  multi.writeUInt16LE(2, multi.length - 12);
  const truncated = valid.subarray(0, valid.length - 1);
  const method = Buffer.from(valid);
  method.writeUInt16LE(99, 8);
  method.writeUInt16LE(99, 30 + "proof.json".length + JSON.stringify({ version: 1 }).length + 10);
  for (const bytes of [
    Buffer.alloc(0),
    multi,
    truncated,
    method,
    zipProof({}, { name: "../proof.json" }),
    zipProof({}, { size: 999999 }),
    Buffer.alloc(MAX_ARCHIVE + 1),
    zipProof({ data: "x".repeat(65536) }, { compressed: true }),
  ]) {
    expect(() => archiveProof(bytes, `sha256:${hash(bytes)}`)).toThrow();
  }
  expect(() => archiveProof(valid, "missing")).toThrow();
});
