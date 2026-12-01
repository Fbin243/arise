import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StageError, runSmoke, stageCandidate } from "./stage.js";
import type { ManifestAsset } from "./metadata.js";
import type { ReleaseSource } from "./releases.js";
import { computeBuildId } from "./build-id.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const buildInfoJson = (version: string, assetsHash: string) =>
  JSON.stringify({ version, assetsHash, buildId: computeBuildId(version, assetsHash) });
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

function fixture(over: { corrupt?: boolean; badInfo?: boolean } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-stage-")));
  dirs.push(root);
  const stem = "arise-1.1.0-darwin-arm64";
  const staging = join(root, "pkg", stem);
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, "arise"), "#!/bin/sh\necho 'arise 1.1.0 (api 1, config 1)'\n", { mode: 0o755 });
  const info = over.badInfo === true ? buildInfoJson("9.9.9", "assets") : buildInfoJson("1.1.0", "assets");
  writeFileSync(join(staging, "build-info.json"), info);
  const packed = Bun.spawnSync(["tar", "-czf", join(root, `${stem}.tar.gz`), "-C", join(root, "pkg"), stem]);
  expect(packed.exitCode).toBe(0);
  const bytes = new Uint8Array(readFileSync(join(root, `${stem}.tar.gz`)));
  const asset: ManifestAsset = {
    name: `${stem}.tar.gz`,
    platform: "darwin",
    arch: "arm64",
    size: bytes.byteLength,
    sha256: sha(bytes),
    binarySha256: sha(readFileSync(join(staging, "arise"))),
    buildId: JSON.parse(info).buildId,
    assetsHash: "assets",
  };
  const served = over.corrupt === true ? Uint8Array.from(bytes, (byte, i) => (i === 20 ? byte ^ 0xff : byte)) : bytes;
  const source: ReleaseSource = { list: () => Promise.reject(new Error("unused")), download: () => Promise.resolve(served) };
  const dest = join(root, "bin", "arise");
  mkdirSync(join(root, "bin"));
  writeFileSync(dest, "old", { mode: 0o755 });
  return { root, asset, source, dest, assets: [{ name: asset.name, size: asset.size, url: "https://api.github.com/a" }] };
}

function input(f: ReturnType<typeof fixture>, smoke = runSmoke) {
  return { source: f.source, assets: f.assets, asset: f.asset, version: "1.1.0", dest: f.dest, id: "op1", smoke };
}

async function failure(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "none";
  } catch (error) {
    return error instanceof StageError ? error.code : "other";
  }
}

describe("stageCandidate", () => {
  test("malicious staging ids fail without deleting the installation or its siblings", async () => {
    const f = fixture();
    const marker = join(f.root, "bin", "marker");
    writeFileSync(marker, "keep");
    for (const id of ["", ".", "..", "../escape", "/absolute"]) {
      await expect(stageCandidate({ ...input(f), id })).rejects.toThrow();
      expect(readFileSync(marker, "utf8")).toBe("keep");
      expect(readFileSync(f.dest, "utf8")).toBe("old");
    }
  });

  test("verifies, unpacks and stages an executable next to the destination", async () => {
    const f = fixture();
    const staged = await stageCandidate(input(f));
    expect(staged.candidate).toBe(join(f.root, "bin", ".arise-upgrade-op1", "arise"));
    expect(statSync(staged.candidate).mode & 0o111).not.toBe(0);
    expect(readFileSync(f.dest, "utf8")).toBe("old");
  });

  test("a corrupted download is rejected before anything is staged", async () => {
    const f = fixture({ corrupt: true });
    expect(await failure(stageCandidate(input(f)))).toBe("digest-mismatch");
    expect(existsSync(join(f.root, "bin", ".arise-upgrade-op1"))).toBe(false);
  });

  test("size drift between the release and the signed manifest is rejected", async () => {
    const f = fixture();
    expect(await failure(stageCandidate({ ...input(f), assets: [{ ...f.assets[0]!, size: 1 }] }))).toBe("size-mismatch");
    expect(await failure(stageCandidate({ ...input(f), assets: [] }))).toBe("asset-missing");
    const short: ReleaseSource = { ...f.source, download: () => Promise.resolve(new Uint8Array(3)) };
    expect(await failure(stageCandidate({ ...input(f), source: short }))).toBe("size-mismatch");
  });

  test("a binary or build info that disagrees with the signed manifest is rejected", async () => {
    const f = fixture();
    expect(await failure(stageCandidate({ ...input(f), asset: { ...f.asset, binarySha256: "0".repeat(64) } }))).toBe("binary-mismatch");
    const g = fixture({ badInfo: true });
    expect(await failure(stageCandidate(input(g)))).toBe("build-mismatch");
    expect(await failure(stageCandidate({ ...input(f), asset: { ...f.asset, assetsHash: "different" } }))).toBe("build-mismatch");
  });

  test("a candidate that does not report the expected version is removed", async () => {
    const f = fixture();
    expect(await failure(stageCandidate(input(f, () => Promise.resolve(false))))).toBe("smoke-failed");
    expect(existsSync(join(f.root, "bin", ".arise-upgrade-op1"))).toBe(false);
  });

  test("download failures keep their typed code", async () => {
    const f = fixture();
    const { SourceError } = await import("./source.js");
    const failing: ReleaseSource = { ...f.source, download: () => Promise.reject(new SourceError("offline", "down")) };
    expect(await failure(stageCandidate({ ...input(f), source: failing }))).toBe("download-offline");
  });

  test("a non-archive payload is a bad archive", async () => {
    const f = fixture();
    const junk = new Uint8Array(f.asset.size);
    const source: ReleaseSource = { ...f.source, download: () => Promise.resolve(junk) };
    expect(await failure(stageCandidate({ ...input(f), source, asset: { ...f.asset, sha256: sha(junk) } }))).toBe("bad-archive");
  });

  test("preexisting staging directories and symlinks are neither overwritten nor removed", async () => {
    const f = fixture();
    const dir = join(f.root, "bin", ".arise-upgrade-op1");
    mkdirSync(dir);
    writeFileSync(join(dir, "arise"), "keep");
    await expect(stageCandidate(input(f))).rejects.toThrow();
    expect(readFileSync(join(dir, "arise"), "utf8")).toBe("keep");
    const target = join(f.root, "external");
    mkdirSync(target);
    writeFileSync(join(target, "arise"), "external");
    const linked = join(f.root, "bin", ".arise-upgrade-linked");
    symlinkSync(target, linked);
    await expect(stageCandidate({ ...input(f), id: "linked" })).rejects.toThrow();
    expect(readFileSync(join(target, "arise"), "utf8")).toBe("external");
    expect(existsSync(linked)).toBe(true);
  });
});

describe("runSmoke", () => {
  test("accepts a binary that prints the version and rejects others", async () => {
    const f = fixture();
    const good = join(f.root, "good");
    writeFileSync(good, "#!/bin/sh\necho 'arise 1.1.0 (api 1, config 1)'\n", { mode: 0o755 });
    const bad = join(f.root, "bad");
    writeFileSync(bad, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    expect(await runSmoke(good, "1.1.0")).toBe(true);
    expect(await runSmoke(good, "1.2.0")).toBe(false);
    expect(await runSmoke(bad, "1.1.0")).toBe(false);
    expect(await runSmoke(join(f.root, "missing"), "1.1.0")).toBe(false);
    writeFileSync(good, "#!/bin/sh\necho 'arise 1.1.00 (api 1, config 1)'\n", { mode: 0o755 });
    expect(await runSmoke(good, "1.1.0")).toBe(false);
  });
});
