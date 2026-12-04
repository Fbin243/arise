import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyReleaseChecksums } from "./release-checksums.ts";

const PACKAGE = "linux-x64-Arise_1.0.0_amd64.deb";
const PACKAGE_BYTES = "normalized Debian package bytes";
const SIGNATURE = `${PACKAGE}.sig`;
const SIGNATURE_BYTES = "fixture signature";

function sha256(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

const PACKAGE_ENTRY = `${sha256(PACKAGE_BYTES)}  ${PACKAGE}\n`;
const SIGNATURE_ENTRY = `${sha256(SIGNATURE_BYTES)}  ${SIGNATURE}\n`;
const LIST = `${PACKAGE_ENTRY}${SIGNATURE_ENTRY}`;

async function withRelease(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "arise-release-checksums-"));
  try {
    writeFileSync(join(dir, PACKAGE), PACKAGE_BYTES);
    writeFileSync(join(dir, SIGNATURE), SIGNATURE_BYTES);
    writeFileSync(join(dir, "SHA256SUMS"), LIST);
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("accepts the intact staged release with the signing job's checksum list digest", async () => {
  await withRelease(async (dir) => {
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).resolves.toBeUndefined();
  });
});

test("rejects changed package bytes, even if a replacement checksum list accompanies them", async () => {
  await withRelease(async (dir) => {
    const changed = PACKAGE_BYTES.toUpperCase();
    writeFileSync(join(dir, PACKAGE), changed);
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).rejects.toThrow("asset digest mismatch");
    writeFileSync(join(dir, "SHA256SUMS"), `${sha256(changed)}  ${PACKAGE}\n${SIGNATURE_ENTRY}`);
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).rejects.toThrow("list digest mismatch");
    await expect(verifyReleaseChecksums(dir, "")).rejects.toThrow("digest is required");
  });
});

test("rejects a missing, extra, or non-regular publication asset", async () => {
  await withRelease(async (dir) => {
    writeFileSync(join(dir, "extra.deb"), PACKAGE_BYTES);
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).rejects.toThrow("inventory");
    rmSync(join(dir, "extra.deb"));
    rmSync(join(dir, PACKAGE));
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).rejects.toThrow("inventory");
    symlinkSync(join(dir, SIGNATURE), join(dir, PACKAGE));
    await expect(verifyReleaseChecksums(dir, sha256(LIST))).rejects.toThrow("inventory");
  });
});

test("rejects missing, extra, duplicate and traversing checksum entries", async () => {
  await withRelease(async (dir) => {
    for (const list of [PACKAGE_ENTRY, `${LIST}${sha256("extra")}  extra.deb\n`]) {
      writeFileSync(join(dir, "SHA256SUMS"), list);
      await expect(verifyReleaseChecksums(dir, sha256(list))).rejects.toThrow("inventory");
    }
    for (const list of [`${LIST}${PACKAGE_ENTRY}`, LIST.replace(PACKAGE, `../${PACKAGE}`)]) {
      writeFileSync(join(dir, "SHA256SUMS"), list);
      await expect(verifyReleaseChecksums(dir, sha256(list))).rejects.toThrow("invalid or duplicate");
    }
  });
});

test("signing job command writes the sorted checksum list and exports its exact digest", async () => {
  const output = mkdtempSync(join(tmpdir(), "arise-release-outputs-"));
  try {
    await withRelease(async (dir) => {
      const list = join(dir, "SHA256SUMS");
      const githubOutput = join(output, "github-output");
      const create = ["bun", join(import.meta.dir, "release-checksums.ts"), "create", dir];
      rmSync(list);
      expect(Bun.spawnSync(create, { env: { ...Bun.env, GITHUB_OUTPUT: undefined } }).exitCode).toBe(1);
      expect(existsSync(list)).toBe(false);
      expect(Bun.spawnSync(create, { env: { ...Bun.env, GITHUB_OUTPUT: githubOutput } }).exitCode).toBe(0);
      expect(readFileSync(list, "utf8")).toBe(LIST);
      expect(readFileSync(githubOutput, "utf8")).toBe(`digest=${sha256(LIST)}\n`);
      await expect(verifyReleaseChecksums(dir, sha256(LIST))).resolves.toBeUndefined();
      expect(Bun.spawnSync(create, { env: { ...Bun.env, GITHUB_OUTPUT: githubOutput } }).exitCode).toBe(1);
    });
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test("publication verifies final bytes after downloading and before uploading to GitHub", async () => {
  const workflow = await Bun.file(new URL("../.github/workflows/release.yml", import.meta.url)).text();
  expect(workflow).toContain(`checksum_digest: \${{ steps.checksums.outputs.digest }}`);
  expect(workflow).toMatch(/\n {6}- name: checksums\n {8}id: checksums\n {8}run: bun scripts\/release-checksums\.ts create release\n/);
  expect(workflow).toMatch(
    /name: release-assets\n\s+path: release\n\s+- name: verify final release bytes\n\s+env:\n\s+CHECKSUM_DIGEST: \$\{\{ needs\.checksums\.outputs\.checksum_digest \}\}\n\s+run: bun scripts\/release-checksums\.ts verify release "\$CHECKSUM_DIGEST"\n\s+- name: publish\n/,
  );
});
