import { describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debianVersion, normalizeDeb } from "./debian-version.ts";

describe("Debian release version mapping", () => {
  it("checks the control-only archive rewrite and fail-closed validation on every platform", () => {
    const result = Bun.spawnSync(["python3", join(import.meta.dir, "debian-control.test.py")], { timeout: 30_000 });
    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).toContain("Ran 6 tests");
  });

  it.each([
    ["1.0.0-rc.1", "1.0.0~rc.1"],
    ["1.0.0-rc.2", "1.0.0~rc.2"],
    ["1.0.0-rc.10", "1.0.0~rc.10"],
    ["12.34.56-rc.0", "12.34.56~rc.0"],
    ["1.0.0", "1.0.0"],
    ["0.0.0", "0.0.0"],
  ])("maps %s to %s without changing the input", (version, expected) => {
    expect(debianVersion(version)).toBe(expected);
  });

  it.each(["", "v1.0.0", "1.0", "01.0.0", "1.0.0-rc.01", "1.0.0-beta.1", "1.0.0~rc.1", "1.0.0+build", "1.0.0\n", "1.0.0;id"])(
    "rejects unsupported version %j",
    (version) => {
      expect(() => debianVersion(version)).toThrow("unsupported release version");
    },
  );

  it("rejects a CLI invocation without inputs", () => {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "debian-version.ts")]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("usage:");
  });

  it("does not invoke Debian tools on other platforms", () => {
    if (process.platform === "linux") {
      expect(process.platform).toBe("linux");
      return;
    }
    expect(() => normalizeDeb("missing.deb", "1.0.0-rc.1")).toThrow("requires Linux");
  });
});

function run(args: string[], input?: Buffer): Buffer {
  const result = Bun.spawnSync(args, { stdin: input, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout;
}

function fixture(root: string, version: string): string {
  const tree = join(root, "tree");
  mkdirSync(join(tree, "DEBIAN"), { recursive: true });
  mkdirSync(join(tree, "usr/bin"), { recursive: true });
  writeFileSync(
    join(tree, "DEBIAN/control"),
    `Package: arise\nVersion: ${version}\nArchitecture: amd64\nMaintainer: Fixture <fixture@example.invalid>\nDescription: fixture\n`,
  );
  writeFileSync(join(tree, "usr/bin/arise"), "arise 1.0.0-rc.1\n");
  chmodSync(join(tree, "usr/bin/arise"), 0o755);
  symlinkSync("arise", join(tree, "usr/bin/arise-link"));
  writeFileSync(join(tree, "DEBIAN/postinst"), `#!/bin/sh\ntouch "${join(root, "executed")}"\n`);
  chmodSync(join(tree, "DEBIAN/postinst"), 0o755);
  writeFileSync(join(tree, "DEBIAN/md5sums"), "fixture checksum contents\n");
  const file = join(root, "Arise_1.0.0-rc.1_amd64.deb");
  run(["dpkg-deb", "--build", "--root-owner-group", "-Zgzip", tree, file]);
  return file;
}

function temporary(check: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "arise-debian-"));
  try {
    check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe.if(process.platform === "linux")("real Debian tools", () => {
  it("reproduces the published RC1 ordering bug and orders normalized numeric RCs before stable", () => {
    expect(run(["dpkg", "--compare-versions", "1.0.0-rc.1", "gt", "1.0.0"]).length).toBe(0);
    const versions = ["1.0.0-rc.1", "1.0.0-rc.2", "1.0.0-rc.10", "1.0.0"].map(debianVersion);
    for (let index = 1; index < versions.length; index += 1) {
      expect(run(["dpkg", "--compare-versions", versions[index - 1] ?? "", "lt", versions[index] ?? ""]).length).toBe(0);
    }
  });

  it("repacks a fresh fixture, preserving payload bytes, control metadata, scripts and package mode", () => {
    temporary((root) => {
      const file = fixture(root, "1.0.0-rc.1");
      chmodSync(file, 0o640);
      const originalStat = statSync(file);
      const payload = run(["ar", "p", file, "data.tar.gz"]);
      const control = run(["dpkg-deb", "--ctrl-tarfile", file]);
      normalizeDeb(file, "1.0.0-rc.1");
      expect(run(["dpkg-deb", "--field", file, "Version"]).toString().trim()).toBe("1.0.0~rc.1");
      expect(run(["ar", "p", file, "data.tar.gz"])).toEqual(payload);
      const after = run(["dpkg-deb", "--ctrl-tarfile", file]);
      const beforeListing = run(["tar", "-tvf", "-"], control).toString();
      const afterListing = run(["tar", "-tvf", "-"], after).toString();
      expect(afterListing).toBe(beforeListing);
      for (const member of ["./postinst", "./md5sums"]) {
        expect(run(["tar", "-xOf", "-", member], after)).toEqual(run(["tar", "-xOf", "-", member], control));
      }
      expect(statSync(file).mode & 0o777).toBe(0o640);
      expect(statSync(file).uid).toBe(originalStat.uid);
      expect(statSync(file).gid).toBe(originalStat.gid);
      expect(readdirSync(root).sort()).toEqual(["Arise_1.0.0-rc.1_amd64.deb", "tree"]);
      expect(run(["dpkg", "--compare-versions", "1.0.0~rc.1", "lt", "1.0.0"]).length).toBe(0);
    });
  });

  it.each(["1.0.0-rc.2", "1.0.0-rc.10"])("normalizes a freshly built %s package through the release command", (version) => {
    temporary((root) => {
      const file = fixture(root, version);
      run([process.execPath, join(import.meta.dir, "debian-version.ts"), version, file]);
      const normalized = run(["dpkg-deb", "--field", file, "Version"]).toString().trim();
      expect(normalized).toBe(debianVersion(version));
      expect(run(["dpkg", "--compare-versions", normalized, "lt", "1.0.0"]).length).toBe(0);
    });
  });

  it.each(["1.0.0", "1.0.0~rc.1"])("leaves matching %s packages byte-for-byte unchanged", (version) => {
    temporary((root) => {
      const file = fixture(root, version);
      const before = readFileSync(file);
      normalizeDeb(file, version.replace("~", "-"));
      expect(readFileSync(file)).toEqual(before);
      expect(readdirSync(root)).not.toContain("executed");
    });
  });

  it("rejects mismatched versions without altering the original or leaking temporary files", () => {
    temporary((root) => {
      const file = fixture(root, "1.0.0-rc.2");
      const before = readFileSync(file);
      expect(() => normalizeDeb(file, "1.0.0-rc.1")).toThrow("does not match");
      expect(readFileSync(file)).toEqual(before);
      expect(readdirSync(root).sort()).toEqual(["Arise_1.0.0-rc.1_amd64.deb", "tree"]);
    });
  });

  it("fails closed on an unsupported archive layout and cleans up after a failed repack", () => {
    temporary((root) => {
      const file = fixture(root, "1.0.0-rc.1");
      const extra = join(root, "extra");
      writeFileSync(extra, "unexpected member");
      run(["ar", "r", file, extra]);
      const before = readFileSync(file);
      expect(() => normalizeDeb(file, "1.0.0-rc.1")).toThrow("unsupported Debian archive layout");
      expect(readFileSync(file)).toEqual(before);
      expect(readdirSync(root).sort()).toEqual(["Arise_1.0.0-rc.1_amd64.deb", "extra", "tree"]);
    });
  });

  it("rejects symlinks and files without a Debian suffix", () => {
    temporary((root) => {
      const file = fixture(root, "1.0.0-rc.1");
      const link = join(root, "link.deb");
      symlinkSync(file, link);
      expect(() => normalizeDeb(link, "1.0.0-rc.1")).toThrow("regular .deb");
      expect(() => normalizeDeb(join(root, "tree/DEBIAN/control"), "1.0.0-rc.1")).toThrow("regular .deb");
    });
  });

  it.each(["1.0.0-rc.2", "1.0.0"])("simulates the documented one-time RC1 transition to %s without installing anything", (version) => {
    temporary((root) => {
      const file = fixture(root, version);
      normalizeDeb(file, version);
      const status = join(root, "status");
      writeFileSync(
        status,
        "Package: arise\nStatus: install ok installed\nArchitecture: amd64\nVersion: 1.0.0-rc.1\nMaintainer: Fixture <fixture@example.invalid>\nDescription: fixture\n\n",
      );
      const output = run([
        "apt-get",
        "-o",
        `Dir::State::status=${status}`,
        "-o",
        `Dir::State::lists=${root}/lists`,
        "-o",
        `Dir::Cache=${root}/cache`,
        "-o",
        "Dir::Etc::sourcelist=/dev/null",
        "-o",
        "Dir::Etc::sourceparts=-",
        "--simulate",
        "--allow-downgrades",
        "--no-remove",
        "install",
        file,
      ]).toString();
      expect(output).toContain("DOWNGRADED");
      expect(output).toContain(debianVersion(version));
      expect(readdirSync(root)).not.toContain("executed");
      expect(readFileSync(status, "utf8")).toContain("Version: 1.0.0-rc.1\n");
    });
  });
});
