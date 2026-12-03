import { afterEach, expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireAppendLock, recoverStaleAppendLock } from "./journal-lock.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(): { dir: string; file: string } {
  const dir = fs.realpathSync(mkdtempSync(join(tmpdir(), "arise-append-lock-")));
  dirs.push(dir);
  return { dir, file: join(dir, "append.lock") };
}

test("append ownership is durable and a live owner is never removed", () => {
  const { dir, file } = fixture();
  const release = acquireAppendLock(dir);
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ pid: process.pid, operation: dir.split("/").at(-1) });
  expect(() => acquireAppendLock(dir)).toThrow();
  expect(() => recoverStaleAppendLock(dir)).toThrow("live or unknown");
  release();
  expect(existsSync(file)).toBe(false);
  expect(recoverStaleAppendLock(dir)).toBe(false);
});

test("a replaced inode or token cannot be removed by the original owner", () => {
  const { dir, file } = fixture();
  const release = acquireAppendLock(dir);
  const owner: Record<string, unknown> = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(`${file}.new`, JSON.stringify({ ...owner, token: randomUUID() }));
  renameSync(`${file}.new`, file);
  expect(() => release()).toThrow("ownership changed");
  expect(existsSync(file)).toBe(true);
});

test("only ESRCH proves death; permission and unknown probe errors preserve evidence", () => {
  const { dir, file } = fixture();
  acquireAppendLock(dir);
  const kill = spyOn(process, "kill");
  try {
    for (const code of ["EPERM", "EIO"]) {
      kill.mockImplementation(() => {
        throw Object.assign(new Error("probe"), { code });
      });
      expect(() => recoverStaleAppendLock(dir)).toThrow("live or unknown");
      expect(existsSync(file)).toBe(true);
    }
    kill.mockImplementation(() => {
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    });
    expect(recoverStaleAppendLock(dir)).toBe(true);
    expect(existsSync(file)).toBe(false);
  } finally {
    kill.mockRestore();
  }
});

test("anonymous malformed and missing-start identities fail closed", () => {
  const { dir, file } = fixture();
  for (const value of ["", "{}", JSON.stringify({ pid: 999999, startId: "", token: randomUUID() })]) {
    writeFileSync(file, value);
    expect(() => recoverStaleAppendLock(dir)).toThrow();
    expect(readFileSync(file, "utf8")).toBe(value);
  }
});

test("a lock replacement during the dead-process probe is preserved", () => {
  const { dir, file } = fixture();
  acquireAppendLock(dir);
  const original = readFileSync(file, "utf8");
  const kill = spyOn(process, "kill").mockImplementation(() => {
    writeFileSync(`${file}.new`, original);
    renameSync(`${file}.new`, file);
    throw Object.assign(new Error("gone"), { code: "ESRCH" });
  });
  try {
    expect(() => recoverStaleAppendLock(dir)).toThrow("ownership changed");
    expect(readFileSync(file, "utf8")).toBe(original);
  } finally {
    kill.mockRestore();
  }
});

test("append acquisition propagates non-contention errors without retrying", () => {
  const { dir, file } = fixture();
  for (const error of [Object.assign(new Error("denied"), { code: "EACCES" }), new Error("unclassified"), { code: "EEXIST" }]) {
    const open = spyOn(fs, "openSync").mockImplementation(() => {
      throw error;
    });
    try {
      let caught: unknown;
      try {
        acquireAppendLock(dir);
      } catch (failure) {
        caught = failure;
      }
      expect(caught).toBe(error);
      expect(open).toHaveBeenCalledTimes(1);
      expect(existsSync(file)).toBe(false);
    } finally {
      open.mockRestore();
    }
  }
});

test("an append waits for a competing process to release its lock without stealing it", async () => {
  const { dir, file } = fixture();
  const gate = join(dir, "release");
  const source = `
import { existsSync } from "node:fs";
import { acquireAppendLock } from ${JSON.stringify(join(import.meta.dir, "journal-lock.ts"))};
const release = acquireAppendLock(${JSON.stringify(dir)});
process.stdout.write("ready");
while (!existsSync(${JSON.stringify(gate)})) await Bun.sleep(1);
release();
`;
  const child = Bun.spawn([process.execPath, "-e", source], { stdout: "pipe", stderr: "pipe" });
  const output = child.stdout.getReader();
  const originalOpen = fs.openSync;
  let contended = false;
  let open: ReturnType<typeof spyOn> | undefined;
  try {
    expect(new TextDecoder().decode((await output.read()).value)).toBe("ready");
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(child.pid);
    open = spyOn(fs, "openSync").mockImplementation((...args) => {
      try {
        return originalOpen(...args);
      } catch (error) {
        if (args[0] === file && !contended) {
          contended = true;
          expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(child.pid);
          writeFileSync(gate, "");
        }
        throw error;
      }
    });
    const release = acquireAppendLock(dir);
    expect(contended).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(process.pid);
    release();
    expect(existsSync(file)).toBe(false);
  } finally {
    open?.mockRestore();
    writeFileSync(gate, "");
    output.releaseLock();
    await child.exited;
  }
  expect(child.exitCode).toBe(0);
  expect(await new Response(child.stderr).text()).toBe("");
});
