import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireFileMutex, createFileMutex, mutexIo } from "./file-mutex.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-file-mutex-")));
  roots.push(root);
  const path = join(root, "mutex.sqlite");
  const source = join(root, "child.ts");
  writeFileSync(
    source,
    [
      `import { acquireFileMutex } from ${JSON.stringify(join(import.meta.dir, "file-mutex.ts"))};`,
      'const path = process.argv[2]; if (path === undefined) throw new Error("missing mutex");',
      "try {",
      "const release = acquireFileMutex(path);",
      'process.stdout.write("held\\n");',
      'if (process.argv[3] === "hold") await new Response(Bun.stdin).text();',
      "release();",
      "} catch (error) { process.stderr.write(String(error)); process.exit(2); }",
    ].join("\n"),
  );
  return { root, path, source };
}

function contender(f: ReturnType<typeof fixture>) {
  return Bun.spawnSync([process.execPath, f.source, f.path], {
    cwd: f.root,
    env: { PATH: "/usr/bin:/bin", HOME: f.root, TMPDIR: f.root },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
}

test("exclusive transactions serialize processes without deleting or replacing the database", () => {
  const f = fixture();
  const release = acquireFileMutex(f.path);
  const stat = lstatSync(f.path);
  expect(stat.mode & 0o777).toBe(0o600);
  expect(contender(f).exitCode).toBe(2);
  expect(() => acquireFileMutex(f.path)).toThrow("already held");
  expect(contender(f).exitCode).toBe(2);
  release();
  release();
  expect(contender(f).exitCode).toBe(0);
  expect(lstatSync(f.path).ino).toBe(stat.ino);
  expect(lstatSync(f.path).dev).toBe(stat.dev);
});

test("kernel ownership is released when a holder dies", async () => {
  const f = fixture();
  const child = Bun.spawn([process.execPath, f.source, f.path, "hold"], {
    cwd: f.root,
    env: { PATH: "/usr/bin:/bin", HOME: f.root, TMPDIR: f.root },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  try {
    const reader = child.stdout.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("held\n");
    expect(contender(f).exitCode).toBe(2);
    const before = lstatSync(f.path).ino;
    child.kill("SIGKILL");
    await child.exited;
    expect(contender(f).exitCode).toBe(0);
    expect(lstatSync(f.path).ino).toBe(before);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
  }
});

test("empty interrupted reservation initializes in place but unknown bytes and sidecars are preserved", () => {
  const f = fixture();
  writeFileSync(f.path, "", { mode: 0o600 });
  const before = lstatSync(f.path).ino;
  acquireFileMutex(f.path)();
  expect(lstatSync(f.path).ino).toBe(before);
  const bad = join(f.root, "unknown.sqlite");
  writeFileSync(bad, "unknown data", { mode: 0o600 });
  expect(() => acquireFileMutex(bad)).toThrow("unknown header");
  expect(readFileSync(bad, "utf8")).toBe("unknown data");
  symlinkSync(bad, `${f.path}-journal`);
  expect(() => acquireFileMutex(f.path)).toThrow("regular");
  expect(readFileSync(bad, "utf8")).toBe("unknown data");
});

test("symlinks, writable parents, public modes and noncanonical paths refuse without repair", () => {
  const f = fixture();
  writeFileSync(f.path, "", { mode: 0o600 });
  chmodSync(f.path, 0o644);
  expect(() => acquireFileMutex(f.path)).toThrow("private");
  chmodSync(f.path, 0o600);
  chmodSync(f.root, 0o777);
  expect(() => acquireFileMutex(f.path)).toThrow("parent");
  chmodSync(f.root, 0o700);
  const linked = join(f.root, "linked");
  symlinkSync(f.path, linked);
  expect(() => acquireFileMutex(linked)).toThrow("regular");
  expect(() => acquireFileMutex(`${f.root}/./mutex.sqlite`)).toThrow("canonical");
  expect(readFileSync(f.path, "utf8")).toBe("");
});

test("renamed in-process ownership cannot open and close an alias of a locked inode", () => {
  const f = fixture();
  const release = acquireFileMutex(f.path);
  const renamed = join(f.root, "renamed.sqlite");
  renameSync(f.path, renamed);
  expect(() => acquireFileMutex(renamed)).toThrow("inode is already held");
  expect(() => release()).toThrow("identity changed");
  expect(existsSync(renamed)).toBe(true);
});

test("sync and open failures retain the permanent reservation and permit a later safe attempt", () => {
  const f = fixture();
  const failed = createFileMutex({
    ...mutexIo,
    sync: () => {
      throw new Error("fixture sync");
    },
  });
  expect(() => failed(f.path)).toThrow("fixture sync");
  const inode = lstatSync(f.path).ino;
  acquireFileMutex(f.path)();
  expect(lstatSync(f.path).ino).toBe(inode);
  const other = join(f.root, "other.sqlite");
  const unopened = createFileMutex({
    ...mutexIo,
    database: () => {
      throw new Error("fixture open");
    },
  });
  expect(() => unopened(other)).toThrow("fixture open");
  expect(existsSync(other)).toBe(true);
  acquireFileMutex(other)();
});

test("uncertain database close permanently poisons local ownership without retrying a possibly closed descriptor", () => {
  const f = fixture();
  let calls = 0;
  const acquire = createFileMutex({
    ...mutexIo,
    closeDatabase: (raw) => {
      mutexIo.closeDatabase(raw);
      calls++;
      throw new Error("fixture close");
    },
  });
  const release = acquire(f.path);
  expect(() => release()).toThrow("fixture close");
  expect(() => acquireFileMutex(f.path)).toThrow("already held");
  expect(() => release()).toThrow("uncertain until process exit");
  expect(calls).toBe(1);
  expect(contender(f).exitCode).toBe(0);
});

test("unsafe sidecars and foreign database headers are not opened or rewritten", () => {
  const f = fixture();
  acquireFileMutex(f.path)();
  writeFileSync(`${f.path}-wal`, "preserved", { mode: 0o600 });
  expect(() => acquireFileMutex(f.path)).toThrow("shared sidecars");
  expect(readFileSync(`${f.path}-wal`, "utf8")).toBe("preserved");
  const subdir = join(f.root, "subdir");
  mkdirSync(subdir);
  expect(() => acquireFileMutex(subdir)).toThrow("regular");
});

test("hard links cannot alias a mutex and foreign version headers are preserved", () => {
  const f = fixture();
  acquireFileMutex(f.path)();
  const alias = join(f.root, "alias.sqlite");
  linkSync(f.path, alias);
  expect(() => acquireFileMutex(alias)).toThrow("regular");
  const other = fixture();
  acquireFileMutex(other.path)();
  const bytes = readFileSync(other.path);
  bytes.writeUInt32BE(99, 60);
  writeFileSync(other.path, bytes);
  expect(() => acquireFileMutex(other.path)).toThrow("unknown header");
  expect(readFileSync(other.path)).toEqual(bytes);
});

test("both file and directory sync failures before or after acknowledgement preserve the database inode", () => {
  for (const point of [1, 2]) {
    for (const after of [false, true]) {
      const f = fixture();
      let calls = 0;
      const acquire = createFileMutex({
        ...mutexIo,
        sync: (fd) => {
          calls++;
          if (calls === point && !after) throw new Error("fixture sync");
          mutexIo.sync(fd);
          if (calls === point && after) throw new Error("fixture sync");
        },
      });
      expect(() => acquire(f.path)).toThrow("fixture sync");
      const inode = lstatSync(f.path).ino;
      acquireFileMutex(f.path)();
      expect(lstatSync(f.path).ino).toBe(inode);
    }
  }
});

test("uncertain file close is not retried and does not permit local reuse", () => {
  const f = fixture();
  let calls = 0;
  const acquire = createFileMutex({
    ...mutexIo,
    close: (fd) => {
      calls++;
      mutexIo.close(fd);
      throw new Error("fixture descriptor close");
    },
  });
  const release = acquire(f.path);
  expect(() => release()).toThrow("fixture descriptor close");
  expect(() => release()).toThrow("uncertain until process exit");
  expect(() => acquireFileMutex(f.path)).toThrow("already held");
  expect(calls).toBe(1);
  expect(contender(f).exitCode).toBe(0);
});

test("acquisition errors retain both original and uncertain-close errors without attempting unsafe cleanup twice", () => {
  const f = fixture();
  let closes = 0;
  const acquire = createFileMutex({
    ...mutexIo,
    sync: () => {
      throw new Error("fixture sync");
    },
    closeDatabase: (raw) => {
      mutexIo.closeDatabase(raw);
      closes++;
      throw new Error("fixture close");
    },
  });
  expect(() => acquire(f.path)).toThrow("acquisition and close failed");
  expect(() => acquireFileMutex(f.path)).toThrow("already held");
  expect(closes).toBe(1);
});

test("unknown or network filesystem types fail before creating a reservation", () => {
  const f = fixture();
  const acquire = createFileMutex({ ...mutexIo, filesystemSupported: () => false });
  expect(() => acquire(f.path)).toThrow("filesystem is unsupported");
  expect(existsSync(f.path)).toBe(false);
});

test.skipIf(process.platform !== "darwin")("the macOS filesystem probe accepts local APFS and rejects devfs", () => {
  const f = fixture();
  expect(mutexIo.filesystemSupported(f.root)).toBe(true);
  expect(mutexIo.filesystemSupported("/dev")).toBe(false);
});

test("the macOS filesystem probe fails closed when the path cannot be inspected", () => {
  const f = fixture();
  expect(mutexIo.filesystemSupported(join(f.root, "missing"), "darwin")).toBe(false);
});

test.skipIf(process.platform !== "darwin")("the Linux filesystem probe rejects macOS filesystem IDs", () => {
  const f = fixture();
  expect(mutexIo.filesystemSupported(f.root, "linux")).toBe(false);
});

test("worker-thread calls refuse before opening descriptors shared with another runtime context", () => {
  const f = fixture();
  const acquire = createFileMutex({ ...mutexIo, mainThread: () => false });
  expect(() => acquire(f.path)).toThrow("main runtime thread");
  expect(existsSync(f.path)).toBe(false);
});
