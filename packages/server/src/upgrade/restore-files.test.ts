import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createSnapshot, restoreSnapshot, verifySnapshot } from "./backup.js";
import { type OwnedTree, ownedTree, removeOwnedTree } from "./safe-tree.js";
import { createSim } from "./test-support.js";

const trees: OwnedTree[] = [];
afterEach(() => {
  for (const tree of trees.splice(0)) removeOwnedTree(tree);
});

function fixture() {
  const sim = createSim();
  writeFileSync(join(sim.root, ".arise-upgrade-owner"), "restore-test:fixture\n", { flag: "wx", mode: 0o600 });
  const owner = ownedTree(dirname(sim.root), basename(sim.root), "restore-test", "fixture");
  if (owner === undefined) throw new Error("fixture ownership is missing");
  trees.push(owner);
  writeFileSync(join(sim.home, "config.yaml"), "original config");
  mkdirSync(join(sim.home, "state", "nested"));
  writeFileSync(join(sim.home, "state", "nested", "a"), "original a");
  const dir = createSnapshot(sim.home, sim.plan.id).dir;
  writeFileSync(join(sim.home, "config.yaml"), "candidate config");
  writeFileSync(join(sim.home, "state", "nested", "a"), "candidate a");
  writeFileSync(join(sim.home, "state", "extra"), "candidate extra");
  return { ...sim, dir, failed: join(dir, "failed") };
}

for (const phase of ["moved-file", "restored-file"] as const) {
  test(`resumes interruption after ${phase} without overwriting candidate evidence`, () => {
    const f = fixture();
    let failed = false;
    expect(() =>
      restoreSnapshot(f.home, f.dir, f.failed, {
        checkpoint: (point) => {
          if (point === phase && !failed) {
            failed = true;
            throw new Error("fixture interruption");
          }
        },
      }),
    ).toThrow("fixture interruption");
    restoreSnapshot(f.home, f.dir, f.failed);
    expect(readFileSync(join(f.home, "config.yaml"), "utf8")).toBe("original config");
    expect(readFileSync(join(f.failed, "tree", "config.yaml"), "utf8")).toBe("candidate config");
    expect(readFileSync(join(f.failed, "tree", "state", "extra"), "utf8")).toBe("candidate extra");
    expect(existsSync(join(f.home, "state", "extra"))).toBe(false);
    expect(verifySnapshot(f.dir)).toEqual([]);
    expect(JSON.parse(readFileSync(join(f.failed, "restore-ledger.json"), "utf8")).phase).toBe("complete");
  });
}

test("restores exact original and dangling symlinks without following either target", () => {
  const f = fixture();
  const first = join(f.root, "first");
  const second = join(f.root, "second");
  writeFileSync(first, "outside original");
  writeFileSync(second, "outside candidate");
  const other = createSim();
  writeFileSync(join(other.root, ".arise-upgrade-owner"), "restore-test:fixture\n", { flag: "wx", mode: 0o600 });
  const owner = ownedTree(dirname(other.root), basename(other.root), "restore-test", "fixture");
  if (owner === undefined) throw new Error("fixture ownership is missing");
  trees.push(owner);
  symlinkSync(first, join(other.home, "state", "link"));
  symlinkSync(join(f.root, "missing"), join(other.home, "state", "dangling"));
  const snapshot = createSnapshot(other.home, other.plan.id).dir;
  unlinkSync(join(other.home, "state", "link"));
  symlinkSync(second, join(other.home, "state", "link"));
  symlinkSync(second, join(other.home, "state", "new-link"));
  restoreSnapshot(other.home, snapshot, join(snapshot, "failed"));
  expect(readlinkSync(join(other.home, "state", "link"))).toBe(first);
  expect(readlinkSync(join(snapshot, "failed", "tree", "state", "link"))).toBe(second);
  expect(readlinkSync(join(other.home, "state", "dangling"))).toBe(join(f.root, "missing"));
  expect(existsSync(join(other.home, "state", "new-link"))).toBe(false);
  expect(readFileSync(first, "utf8")).toBe("outside original");
  expect(readFileSync(second, "utf8")).toBe("outside candidate");
});

test("changed evidence, snapshot binding and restored targets refuse resume without overwriting", () => {
  const f = fixture();
  let saved = "";
  expect(() =>
    restoreSnapshot(f.home, f.dir, f.failed, {
      checkpoint: (phase, rel) => {
        if (phase === "restored-file") {
          saved = rel;
          throw new Error("fixture interruption");
        }
      },
    }),
  ).toThrow();
  writeFileSync(join(f.home, saved), "operator edit");
  expect(() => restoreSnapshot(f.home, f.dir, f.failed)).toThrow("refusing to overwrite");
  expect(readFileSync(join(f.home, saved), "utf8")).toBe("operator edit");
  expect(readFileSync(join(f.failed, "tree", "config.yaml"), "utf8")).toBe("candidate config");
  const ledger = join(f.failed, "restore-ledger.json");
  const raw = JSON.parse(readFileSync(ledger, "utf8"));
  writeFileSync(ledger, JSON.stringify({ ...raw, snapshot: "0".repeat(64) }));
  expect(() => restoreSnapshot(f.home, f.dir, f.failed)).toThrow("snapshot mismatch");
});

test("changed moved evidence is preserved and stops restoration before publishing snapshot data", () => {
  const f = fixture();
  let moved = "";
  expect(() =>
    restoreSnapshot(f.home, f.dir, f.failed, {
      checkpoint: (phase, rel) => {
        if (phase === "moved-file") {
          moved = rel;
          throw new Error("fixture interruption");
        }
      },
    }),
  ).toThrow();
  const evidence = join(f.failed, "tree", moved);
  writeFileSync(evidence, "changed evidence");
  expect(() => restoreSnapshot(f.home, f.dir, f.failed)).toThrow("evidence changed");
  expect(readFileSync(evidence, "utf8")).toBe("changed evidence");
  expect(existsSync(join(f.home, moved))).toBe(false);
});

test("missing ledger leaves owned incomplete evidence untouched instead of inventing restore progress", () => {
  const f = fixture();
  expect(() =>
    restoreSnapshot(f.home, f.dir, f.failed, {
      checkpoint: () => {
        throw new Error("fixture interruption");
      },
    }),
  ).toThrow();
  unlinkSync(join(f.failed, "restore-ledger.json"));
  expect(() => restoreSnapshot(f.home, f.dir, f.failed)).toThrow();
  expect(existsSync(join(f.failed, "tree"))).toBe(true);
  expect(existsSync(join(f.failed, "restore-ledger.json"))).toBe(false);
});
