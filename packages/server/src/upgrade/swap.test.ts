import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SwapError, binaryStamp, keepOldCopy, restoreBinary, sameDevice, stagingPaths, swapIn, verifyDestination } from "./swap.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

function install() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-swap-")));
  dirs.push(root);
  const dest = join(root, "arise");
  writeFileSync(dest, "old", { mode: 0o755 });
  const staging = stagingPaths(dest, "op1");
  mkdirSync(staging.dir);
  writeFileSync(staging.candidate, "new", { mode: 0o755 });
  return { root, dest, ...staging, stamp: binaryStamp(dest) };
}

describe("swapIn", () => {
  test("replaces the binary atomically and leaves the old inode content untouched elsewhere", () => {
    const i = install();
    const oldCopy = join(i.root, "old-copy");
    keepOldCopy(i.dest, oldCopy);
    swapIn(i.dest, i.candidate, i.stamp);
    expect(readFileSync(i.dest, "utf8")).toBe("new");
    expect(existsSync(i.candidate)).toBe(false);
    expect(readFileSync(oldCopy, "utf8")).toBe("old");
    expect(statSync(oldCopy).mode & 0o777).toBe(0o755);
  });

  test("refuses when the destination changed since inspection", () => {
    const i = install();
    writeFileSync(i.dest, "someone else replaced it");
    expect(() => swapIn(i.dest, i.candidate, i.stamp)).toThrow("changed since it was inspected");
    expect(readFileSync(i.dest, "utf8")).toBe("someone else replaced it");
    expect(existsSync(i.candidate)).toBe(true);
  });

  test("refuses a destination that became a symlink", () => {
    const i = install();
    const target = join(i.root, "real");
    writeFileSync(target, "x");
    rmSync(i.dest);
    symlinkSync(target, i.dest);
    expect(() => verifyDestination(i.dest, i.stamp)).toThrow(SwapError);
  });

  test("refuses when the install directory is no longer writable", () => {
    const i = install();
    chmodSync(i.root, 0o500);
    const attempt = () => swapIn(i.dest, i.candidate, i.stamp);
    if (process.getuid?.() !== 0) expect(attempt).toThrow("no longer writable");
    chmodSync(i.root, 0o700);
    expect(readFileSync(i.dest, "utf8")).toBe("old");
  });

  test("a cross-device rename is reported and leaves the old binary in place", () => {
    const i = install();
    const exdev = () => {
      throw Object.assign(new Error("cross-device link"), { code: "EXDEV" });
    };
    expect(() => swapIn(i.dest, i.candidate, i.stamp, { rename: exdev })).toThrow(SwapError);
    expect(readFileSync(i.dest, "utf8")).toBe("old");
    const generic = () => {
      throw new Error("boom");
    };
    expect(() => swapIn(i.dest, i.candidate, i.stamp, { rename: generic })).toThrow("boom");
  });

  test("staging happens next to the destination on the same device", () => {
    const i = install();
    expect(sameDevice(i.root, i.dir)).toBe(true);
    expect(i.dir.startsWith(i.root)).toBe(true);
  });

  test("a post-rename sync failure is uncertain rather than safe to restart the old destination", () => {
    const i = install();
    let error: unknown;
    try {
      swapIn(i.dest, i.candidate, i.stamp, {
        rename: renameSync,
        sync: () => {
          throw new Error("disk sync failed");
        },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SwapError);
    expect(error instanceof SwapError ? error.code : undefined).toBe("swap-uncertain");
    expect(readFileSync(i.dest, "utf8")).toBe("new");
  });
});

describe("restoreBinary", () => {
  test("preexisting restore temporary files and links are preserved", () => {
    const i = install();
    const oldCopy = join(i.root, "old-copy");
    keepOldCopy(i.dest, oldCopy);
    const temp = join(i.root, ".arise-restore-op1");
    writeFileSync(temp, "keep");
    expect(() => restoreBinary(i.dest, oldCopy, "op1")).toThrow();
    expect(readFileSync(temp, "utf8")).toBe("keep");
    rmSync(temp);
    const marker = join(i.root, "marker");
    writeFileSync(marker, "outside");
    symlinkSync(marker, temp);
    expect(() => restoreBinary(i.dest, oldCopy, "op1")).toThrow();
    expect(readFileSync(marker, "utf8")).toBe("outside");
    expect(readFileSync(i.dest, "utf8")).toBe("old");
  });

  test("puts the old binary back from the immutable copy and can be repeated", () => {
    const i = install();
    const oldCopy = join(i.root, "old-copy");
    keepOldCopy(i.dest, oldCopy);
    swapIn(i.dest, i.candidate, i.stamp);
    restoreBinary(i.dest, oldCopy, "op1");
    restoreBinary(i.dest, oldCopy, "op1");
    expect(readFileSync(i.dest, "utf8")).toBe("old");
    expect(statSync(i.dest).mode & 0o111).not.toBe(0);
    expect(readFileSync(oldCopy, "utf8")).toBe("old");
  });

  test("reports a missing copy without damaging the destination", () => {
    const i = install();
    expect(() => restoreBinary(i.dest, join(i.root, "missing"), "op1")).toThrow(SwapError);
    expect(readFileSync(i.dest, "utf8")).toBe("old");
  });
});

test("the stamp tracks content changes and missing files", () => {
  const i = install();
  expect(binaryStamp(null)).toBe("none");
  expect(binaryStamp(join(i.root, "gone"))).toBe("missing");
  writeFileSync(i.dest, "longer content");
  expect(binaryStamp(i.dest)).not.toBe(i.stamp);
});
