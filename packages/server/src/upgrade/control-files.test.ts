import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoControlFiles, rejectManagedControlRoot, verifyInstallationControl } from "./control-files.js";
import { acquireRecoveryGuard } from "./recovery-lock.js";
import { createOwnedTree } from "./safe-tree.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-control-files-")));
  roots.push(root);
  return root;
}

test("only bounded private installation controls with a matching permanent binding may be excluded", () => {
  const root = fixture();
  const gate = join(root, ".arise-upgrade.lock.gate");
  acquireRecoveryGuard(gate, "op1")();
  expect(() => verifyInstallationControl(gate)).not.toThrow();
  const bytes = readFileSync(gate, "utf8");
  chmodSync(gate, 0o644);
  expect(() => verifyInstallationControl(gate)).toThrow("unrecognized");
  chmodSync(gate, 0o600);
  writeFileSync(gate, bytes.replace(/"ino":"[^"]+"/, '"ino":"different"'));
  expect(() => verifyInstallationControl(gate)).toThrow("identity changed");
});

test("managed disposable ancestors refuse before a mutex is created", () => {
  const root = fixture();
  for (const scope of ["stage", "snapshot"]) {
    const tree = createOwnedTree(root, scope, scope, "op1");
    const nested = join(tree.root, tree.name, "nested");
    mkdirSync(nested);
    const gate = join(nested, ".arise-upgrade.lock.gate");
    expect(() => acquireRecoveryGuard(gate, "op1")).toThrow("disposable");
    expect(existsSync(`${gate}.sqlite`)).toBe(false);
  }
  expect(() => rejectManagedControlRoot(join(root, "gate"))).not.toThrow();
});

test("pruning scans ordinary directories but never follows symlinks or opens reserved mutex entries", () => {
  const root = fixture();
  const outside = fixture();
  writeFileSync(join(outside, ".arise-upgrade.lock.gate.sqlite"), "protected");
  symlinkSync(outside, join(root, "link"));
  mkdirSync(join(root, "nested"));
  writeFileSync(join(root, "nested", "ordinary"), "keep");
  expect(() => assertNoControlFiles(root)).not.toThrow();
  writeFileSync(join(root, "nested", "upgrade.lock.gate.sqlite-journal"), "preserve");
  expect(() => assertNoControlFiles(root)).toThrow("cannot be pruned");
  expect(readFileSync(join(root, "nested", "ordinary"), "utf8")).toBe("keep");
  expect(readFileSync(join(outside, ".arise-upgrade.lock.gate.sqlite"), "utf8")).toBe("protected");
});

test("unknown or oversized managed ownership markers cannot be silently ignored", () => {
  const root = fixture();
  const owner = join(root, ".arise-upgrade-owner");
  writeFileSync(owner, "x".repeat(4097), { mode: 0o600 });
  expect(() => rejectManagedControlRoot(join(root, "gate"))).toThrow("too large");
  chmodSync(owner, 0o644);
  expect(() => rejectManagedControlRoot(join(root, "gate"))).toThrow("unrecognized");
});
