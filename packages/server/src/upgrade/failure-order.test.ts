import { afterEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createSnapshot, restoreSnapshot, snapshotDir, verifySnapshot } from "./backup.js";
import { FailureIo } from "./failure-fixtures/io.js";
import { appendDurable, writeAtomic } from "./fsio.js";
import { ownedTree, type OwnedTree, removeOwnedTree } from "./safe-tree.js";
import { restoreBinary } from "./swap.js";
import { createSim } from "./test-support.js";

const trees: OwnedTree[] = [];
afterEach(() => {
  for (const tree of trees.splice(0)) removeOwnedTree(tree);
});

function fixture() {
  const sim = createSim();
  writeFileSync(join(sim.root, ".arise-upgrade-owner"), "failure-order:fixture\n", { flag: "wx", mode: 0o600 });
  const tree = ownedTree(dirname(sim.root), basename(sim.root), "failure-order", "fixture");
  if (tree === undefined) throw new Error("fixture ownership is missing");
  trees.push(tree);
  mkdirSync(join(sim.home, "state", "nested"));
  writeFileSync(join(sim.home, "state", "nested", "data"), "original");
  return sim;
}

function restoreFixture() {
  const f = fixture();
  symlinkSync("original-missing", join(f.home, "state", "link"));
  const dir = createSnapshot(f.home, f.plan.id).dir;
  writeFileSync(join(f.home, "state", "nested", "data"), "candidate");
  writeFileSync(join(f.home, "arise.db"), "candidate database evidence");
  writeFileSync(join(f.home, "arise.db-wal"), "candidate WAL evidence");
  return { ...f, dir, failed: join(dir, "failed") };
}

function evidence(f: ReturnType<typeof restoreFixture>): void {
  for (const [rel, content] of [
    ["state/nested/data", "candidate"],
    ["arise.db", "candidate database evidence"],
    ["arise.db-wal", "candidate WAL evidence"],
  ] as const) {
    const saved = join(f.failed, "tree", rel);
    const path = existsSync(saved) ? saved : join(f.home, rel);
    expect(readFileSync(path, "utf8")).toBe(content);
  }
  expect(verifySnapshot(f.dir)).toEqual([]);
}

test("every restore sync/rename failure prefix preserves candidate evidence and either resumes or explicitly blocks", () => {
  const baseline = restoreFixture();
  const trace = new FailureIo(baseline.root);
  restoreSnapshot(baseline.home, baseline.dir, baseline.failed, { io: trace.deps });
  expect(trace.trace.some((event) => event.startsWith("rename:"))).toBe(true);
  expect(trace.trace.some((event) => event.startsWith("sync:"))).toBe(true);
  for (const order of ["before", "after"] as const) {
    for (let index = 0; index < trace.trace.length; index++) {
      const f = restoreFixture();
      const io = new FailureIo(f.root, index, order);
      expect(() => restoreSnapshot(f.home, f.dir, f.failed, { io: io.deps })).toThrow(`injected ${order}`);
      expect(io.trace).toEqual(trace.trace.slice(0, index + 1));
      evidence(f);
      let blocked = false;
      try {
        restoreSnapshot(f.home, f.dir, f.failed);
      } catch (error) {
        blocked = true;
        expect(error).toBeInstanceOf(Error);
        expect(error instanceof Error && /ENOENT|EEXIST/.test(error.message)).toBe(true);
      }
      evidence(f);
      if (!blocked) {
        expect(readFileSync(join(f.home, "state", "nested", "data"), "utf8")).toBe("original");
        expect(readlinkSync(join(f.home, "state", "link"))).toBe("original-missing");
        expect(existsSync(join(f.home, "arise.db-wal"))).toBe(false);
      }
    }
  }
}, 60000);

test("snapshot failure prefixes never mutate home or acknowledge incomplete publication", () => {
  const baseline = fixture();
  const trace = new FailureIo(baseline.root);
  createSnapshot(baseline.home, baseline.plan.id, { copy: copyFileSync, now: () => 1, io: trace.deps });
  expect(trace.trace.at(-1)).toBe("sync:home/backups/upgrades");
  for (const order of ["before", "after"] as const) {
    for (let index = 0; index < trace.trace.length; index++) {
      const f = fixture();
      const io = new FailureIo(f.root, index, order);
      expect(() => createSnapshot(f.home, f.plan.id, { copy: copyFileSync, now: () => 1, io: io.deps })).toThrow(`injected ${order}`);
      expect(io.trace).toEqual(trace.trace.slice(0, index + 1));
      expect(readFileSync(join(f.home, "state", "nested", "data"), "utf8")).toBe("original");
      const dir = snapshotDir(f.home, f.plan.id);
      if (existsSync(dir)) expect(verifySnapshot(dir)).toEqual([]);
    }
  }
}, 60000);

test("rollback binary is synced before rename and every failed prefix preserves the immutable old copy", () => {
  const baseline = fixture();
  const trace = new FailureIo(baseline.root);
  restoreBinary(baseline.plan.dest, baseline.plan.oldCopy, baseline.plan.id, trace.deps);
  expect(trace.trace).toEqual(["sync:bin/.arise-restore-op1", "rename:bin/.arise-restore-op1=>bin/arise", "sync:bin"]);
  for (const order of ["before", "after"] as const) {
    for (let index = 0; index < trace.trace.length; index++) {
      const f = fixture();
      writeFileSync(f.plan.dest, "NEW");
      const io = new FailureIo(f.root, index, order);
      expect(() => restoreBinary(f.plan.dest, f.plan.oldCopy, f.plan.id, io.deps)).toThrow();
      expect(io.trace).toEqual(trace.trace.slice(0, index + 1));
      expect(readFileSync(f.plan.oldCopy, "utf8")).toBe("OLD");
      expect(readFileSync(f.plan.dest, "utf8")).toBe(index === 0 || (index === 1 && order === "before") ? "NEW" : "OLD");
    }
  }
});

test("atomic checkpoint and append failures stop at the exact file-sync/rename/directory-sync prefix", () => {
  for (const kind of ["atomic", "append"] as const) {
    const baseline = fixture();
    const trace = new FailureIo(baseline.root);
    const write = (home: string, io: FailureIo) => {
      const path = join(home, "checkpoint");
      if (kind === "atomic") writeAtomic(path, "new", 0o600, io.deps);
      else appendDurable(path, "new", io.deps);
    };
    write(baseline.home, trace);
    expect(trace.trace.length).toBe(kind === "atomic" ? 3 : 2);
    for (const order of ["before", "after"] as const) {
      for (let index = 0; index < trace.trace.length; index++) {
        const f = fixture();
        writeFileSync(join(f.home, "checkpoint"), "old");
        const io = new FailureIo(f.root, index, order);
        expect(() => write(f.home, io)).toThrow(`injected ${order}`);
        expect(io.trace).toEqual(trace.trace.slice(0, index + 1));
        const content = readFileSync(join(f.home, "checkpoint"), "utf8");
        expect(kind === "append" ? content === "oldnew" : ["old", "new"].includes(content)).toBe(true);
      }
    }
  }
});
