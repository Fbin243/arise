import { describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { ArchiveError, extractMembers } from "./archive.js";

function header(name: string, size: number, type: string, linkname = ""): Uint8Array {
  const block = new Uint8Array(512);
  const put = (value: string, at: number) => block.set(new TextEncoder().encode(value), at);
  put(name, 0);
  put("0000755\0", 100);
  put("0000000\0", 108);
  put("0000000\0", 116);
  put(`${size.toString(8).padStart(11, "0")}\0`, 124);
  put("00000000000\0", 136);
  put("        ", 148);
  put(type, 156);
  put(linkname, 157);
  put("ustar\0", 257);
  put("00", 263);
  const sum = block.reduce((a, b) => a + b, 0);
  put(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

function entry(name: string, body: string, type = "0", linkname = ""): Uint8Array {
  const data = new TextEncoder().encode(body);
  const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
  padded.set(data);
  return new Uint8Array([...header(name, data.length, type, linkname), ...padded]);
}

function tarball(...entries: Uint8Array[]): Uint8Array {
  return gzipSync(new Uint8Array([...entries.flatMap((e) => [...e]), ...new Uint8Array(1024)]));
}

function paxRecord(value: string): string {
  let length = value.length + 3;
  while (`${length} ${value}\n`.length !== length) length = `${length} ${value}\n`.length;
  return `${length} ${value}\n`;
}

function code(work: () => unknown): string {
  try {
    work();
    return "none";
  } catch (error) {
    return error instanceof ArchiveError ? error.code : "other";
  }
}

describe("extractMembers", () => {
  test("extracts only the wanted regular members", () => {
    const archive = tarball(
      entry("stem/", "", "5"),
      entry("stem/arise", "BINARY"),
      entry("stem/README.md", "doc"),
      entry("stem/build-info.json", "{}"),
    );
    const found = extractMembers(archive, ["stem/arise", "stem/build-info.json"], 1_000_000);
    expect(new TextDecoder().decode(found.get("stem/arise"))).toBe("BINARY");
    expect([...found.keys()].sort()).toEqual(["stem/arise", "stem/build-info.json"]);
  });

  test("rejects symlinks, hardlinks, devices, traversal and absolute paths", () => {
    expect(code(() => extractMembers(tarball(entry("stem/arise", "", "2", "/etc/passwd")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("stem/arise", "", "1", "other")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("stem/dev", "", "3")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("../arise", "x")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("stem/../../arise", "x")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("/abs/arise", "x")), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("stem\\arise", "x")), ["stem/arise"], 1e6))).toBe("bad-archive");
  });

  test("rejects duplicates and missing members", () => {
    expect(code(() => extractMembers(tarball(entry("stem/arise", "a"), entry("stem/arise", "b")), ["stem/arise"], 1e6))).toBe(
      "duplicate-member",
    );
    expect(code(() => extractMembers(tarball(entry("stem/other", "a")), ["stem/arise"], 1e6))).toBe("missing-member");
  });

  test("rejects invalid or oversized archives", () => {
    expect(code(() => extractMembers(new Uint8Array([1, 2, 3]), ["x"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(tarball(entry("stem/arise", "x".repeat(5000))), ["stem/arise"], 1000))).toBe("too-large");
    const truncated = gzipSync(entry("stem/arise", "x".repeat(1000)).slice(0, 700));
    expect(code(() => extractMembers(truncated, ["stem/arise"], 1e6))).toBe("bad-archive");
  });

  test("honours pax and GNU long names", () => {
    const long = `stem/${"d/".repeat(60)}arise`;
    const pax = entry("PaxHeader", paxRecord(`path=${long}`), "x");
    const named = tarball(pax, entry("short", "VIA-PAX"));
    expect(code(() => extractMembers(named, [long], 1e6))).toBe("none");
    const gnu = tarball(entry("././@LongLink", long, "L"), entry("short", "VIA-GNU"));
    expect(new TextDecoder().decode(extractMembers(gnu, [long], 1e6).get(long))).toBe("VIA-GNU");
  });

  test("a numeric field that is not octal is rejected", () => {
    const bad = header("stem/arise", 0, "0");
    bad.set(new TextEncoder().encode("zzzzzzzzzzz\0"), 124);
    expect(code(() => extractMembers(gzipSync(new Uint8Array([...bad, ...new Uint8Array(1024)])), ["stem/arise"], 1e6))).toBe(
      "bad-archive",
    );
  });

  test("rejects header tampering and missing or nonzero archive trailers", () => {
    const tampered = entry("stem/arise", "ok");
    tampered[0] = 120;
    expect(code(() => extractMembers(tarball(tampered), ["stem/arise"], 1e6))).toBe("bad-archive");
    expect(code(() => extractMembers(gzipSync(entry("stem/arise", "ok")), ["stem/arise"], 1e6))).toBe("bad-archive");
    const trailing = new Uint8Array([...entry("stem/arise", "ok"), ...new Uint8Array(1024), 1]);
    expect(code(() => extractMembers(gzipSync(trailing), ["stem/arise"], 1e6))).toBe("bad-archive");
  });

  test("bounds extension headers and rejects unsupported type flags", () => {
    const extensions = Array.from({ length: 65 }, () => entry("PaxHeader", paxRecord("mtime=1"), "x"));
    expect(code(() => extractMembers(tarball(...extensions, entry("stem/arise", "ok")), ["stem/arise"], 1e6))).toBe("bad-archive");
    for (const kind of ["7", "g", "S"]) {
      expect(code(() => extractMembers(tarball(entry("stem/arise", "ok", kind)), ["stem/arise"], 1e6))).toBe("bad-archive");
    }
  });

  test("rejects malformed, ambiguous, unsafe or unsupported pax attributes", () => {
    for (const body of ["5 path=x\n", paxRecord("path=../arise"), paxRecord("size=1"), paxRecord("path=a") + paxRecord("path=b")]) {
      expect(code(() => extractMembers(tarball(entry("PaxHeader", body, "x"), entry("stem/arise", "ok")), ["stem/arise"], 1e6))).toBe(
        "bad-archive",
      );
    }
    expect(code(() => extractMembers(tarball(entry("PaxHeader", paxRecord("path=stem/arise"), "x")), ["stem/arise"], 1e6))).toBe(
      "bad-archive",
    );
  });

  test("rejects aliases of the same binary and empty normalized paths", () => {
    expect(code(() => extractMembers(tarball(entry("stem/arise", "a"), entry("./stem//arise", "b")), ["stem/arise"], 1e6))).toBe(
      "duplicate-member",
    );
    expect(code(() => extractMembers(tarball(entry("./", "", "5")), [], 1e6))).toBe("bad-archive");
  });
});
