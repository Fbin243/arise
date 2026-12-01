import { afterEach, expect, test } from "bun:test";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireFileMutex } from "@arise/core";
import { processLockDeps } from "../boot/home-lock.js";
import { markerIo, publishMarker, type MarkerIo } from "./acquisition-marker.js";
import { acquireRecoveryGuard } from "./recovery-lock.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-acquisition-marker-")));
  roots.push(root);
  return { root, path: join(root, "upgrade.lock.gate") };
}

function legacy(path: string, extra: { startId?: string; operation?: string } = {}): string {
  const bytes = JSON.stringify({ pid: process.pid, startId: "former-start", token: "legacy-token", operation: "op1", ...extra });
  writeFileSync(path, bytes, { mode: 0o600 });
  return bytes;
}

function publish(path: string, io: MarkerIo): void {
  const release = acquireFileMutex(`${path}.sqlite`);
  try {
    publishMarker({ path, operation: "op1", recover: true }, io);
  } finally {
    release();
  }
}

test("explicit recovery promotes only a proven-dead legacy owner in place and permanently excludes legacy acquisition", () => {
  const f = fixture();
  legacy(f.path);
  const inode = lstatSync(f.path).ino;
  expect(() => acquireRecoveryGuard(f.path, "op1")).toThrow("explicit recovery");
  const release = acquireRecoveryGuard(f.path, "op1", true);
  expect(lstatSync(f.path).ino).toBe(inode);
  expect(JSON.parse(readFileSync(f.path, "utf8")).protocol).toBe(2);
  expect(() => openSync(f.path, "wx", 0o600)).toThrow();
  expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow("already held");
  release();
  expect(() => openSync(f.path, "wx", 0o600)).toThrow();
  acquireRecoveryGuard(f.path, "other")();
  expect(lstatSync(f.path).ino).toBe(inode);
});

test("live, foreign, malformed and incomplete legacy markers remain byte-for-byte unchanged", () => {
  const variants = [{ startId: processLockDeps.startId(process.pid) }, { operation: "another" }, { startId: "" }];
  for (const extra of variants) {
    const f = fixture();
    const bytes = legacy(f.path, extra);
    expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow();
    expect(readFileSync(f.path, "utf8")).toBe(bytes);
  }
  for (const bytes of ["", "{", "unknown", "{}"]) {
    const f = fixture();
    writeFileSync(f.path, bytes, { mode: 0o600 });
    expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow();
    expect(readFileSync(f.path, "utf8")).toBe(bytes);
  }
});

test("replaced permanent database identities and replacement owners are never adopted or deleted", () => {
  const f = fixture();
  acquireRecoveryGuard(f.path, "op1")();
  const marker = readFileSync(f.path, "utf8");
  const saved = `${f.path}.sqlite.saved`;
  renameSync(`${f.path}.sqlite`, saved);
  expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow("replaced");
  expect(readFileSync(f.path, "utf8")).toBe(marker);
  expect(existsSync(saved)).toBe(true);
  const replacement = legacy(f.path, { startId: processLockDeps.startId(process.pid) });
  expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow("live");
  expect(readFileSync(f.path, "utf8")).toBe(replacement);
});

test("write, truncate, sync and parent-sync errors never create an absent legacy gate window", () => {
  for (const point of ["write", "truncate", "sync", "parent"] as const) {
    const f = fixture();
    const bytes = legacy(f.path);
    const inode = lstatSync(f.path).ino;
    const fail = () => {
      throw new Error(`fixture ${point}`);
    };
    const io = { ...markerIo };
    if (point === "write") io.write = fail;
    if (point === "truncate") io.truncate = fail;
    if (point === "sync") io.sync = fail;
    if (point === "parent") io.syncParent = fail;
    expect(() => publish(f.path, io)).toThrow(`fixture ${point}`);
    expect(lstatSync(f.path).ino).toBe(inode);
    expect(() => openSync(f.path, "wx", 0o600)).toThrow();
    if (point === "write") expect(readFileSync(f.path, "utf8")).toBe(bytes);
  }
});

test("interrupted initial publication preserves the empty marker rather than guessing its owner", () => {
  const f = fixture();
  expect(() =>
    publish(f.path, {
      ...markerIo,
      write: () => {
        throw new Error("fixture write");
      },
    }),
  ).toThrow("fixture write");
  expect(readFileSync(f.path, "utf8")).toBe("");
  expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow();
  expect(readFileSync(f.path, "utf8")).toBe("");
});

test("valid unacknowledged markers replay sync and directory durability before entering the critical section", () => {
  const f = fixture();
  expect(() =>
    publish(f.path, {
      ...markerIo,
      sync: () => {
        throw new Error("fixture sync");
      },
    }),
  ).toThrow("fixture sync");
  const calls: string[] = [];
  publish(f.path, {
    ...markerIo,
    write: () => {
      throw new Error("existing marker must not be rewritten");
    },
    sync: (fd) => {
      calls.push("file");
      markerIo.sync(fd);
    },
    syncParent: (path) => {
      calls.push("parent");
      markerIo.syncParent(path);
    },
  });
  expect(calls).toEqual(["file", "parent"]);
});

test("a close error is surfaced without unlinking or republishing the permanent marker", () => {
  const f = fixture();
  expect(() =>
    publish(f.path, {
      ...markerIo,
      close: (fd) => {
        closeSync(fd);
        throw new Error("fixture close");
      },
    }),
  ).toThrow("fixture close");
  const inode = lstatSync(f.path).ino;
  acquireRecoveryGuard(f.path, "op1", true)();
  expect(lstatSync(f.path).ino).toBe(inode);
});

test("a partial in-place publication cannot admit a legacy writer and remains conservative after interruption", () => {
  const f = fixture();
  legacy(f.path);
  const inode = lstatSync(f.path).ino;
  expect(() =>
    publish(f.path, {
      ...markerIo,
      write: (fd, bytes) => {
        if (typeof fd !== "number" || typeof bytes !== "string") throw new Error("unexpected fixture input");
        expect(() => openSync(f.path, "wx", 0o600)).toThrow();
        writeSync(fd, bytes.slice(0, 12));
        expect(() => openSync(f.path, "wx", 0o600)).toThrow();
        throw new Error("fixture partial publication");
      },
    }),
  ).toThrow("fixture partial publication");
  const evidence = readFileSync(f.path, "utf8");
  expect(() => acquireRecoveryGuard(f.path, "op1", true)).toThrow();
  expect(readFileSync(f.path, "utf8")).toBe(evidence);
  expect(lstatSync(f.path).ino).toBe(inode);
});

test("publication and uncertain close failures both survive in the reported error", () => {
  const f = fixture();
  expect(() =>
    publish(f.path, {
      ...markerIo,
      write: () => {
        throw new Error("fixture write");
      },
      close: (fd) => {
        closeSync(fd);
        throw new Error("fixture close");
      },
    }),
  ).toThrow("publication and close failed");
  expect(readFileSync(f.path, "utf8")).toBe("");
});
