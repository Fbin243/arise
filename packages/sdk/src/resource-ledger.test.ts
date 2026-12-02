import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconcileResources, registerResource, releaseResource } from "./resource-ledger.js";

const roots: string[] = [];
const owner = { pid: 900000, startId: "original", groupId: 900000 };
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "resource-ledger-")));
  roots.push(root);
  const ledger = join(root, "resources");
  const target = join(root, "tree");
  mkdirSync(target, { mode: 0o700 });
  writeFileSync(join(target, "data"), "owned");
  const entry = registerResource(ledger, target, { kind: "tree", owner, scope: "scope-1" });
  return { root, ledger, target, entry, now: entry.createdAt + 60_000 };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("dry runs retain all resource bytes and timestamps while applied cleanup removes proven orphan trees", () => {
  const f = fixture();
  const path = join(f.ledger, `${f.entry.id}.json`);
  const bytes = readFileSync(path);
  const before = lstatSync(path).mtimeMs;
  const preview = reconcileResources(f.ledger, { now: f.now, dryRun: true, probe: () => ({ status: "dead" }) });
  expect(preview.actions[0]?.result).toBe("would-remove");
  expect(readFileSync(path)).toEqual(bytes);
  expect(lstatSync(path).mtimeMs).toBe(before);
  expect(readFileSync(join(f.target, "data"), "utf8")).toBe("owned");
  expect(reconcileResources(f.ledger, { now: f.now, probe: () => ({ status: "dead" }) }).actions[0]?.result).toBe("removed");
  expect(readdirSync(f.ledger)).toEqual([]);
  expect(readdirSync(f.root)).toEqual(["resources"]);
});

test("live, unknown and young resource owners are preserved", () => {
  const f = fixture();
  expect(reconcileResources(f.ledger, { now: f.now, probe: () => ({ status: "alive", identity: owner }) }).actions[0]?.result).toBe(
    "live-owner",
  );
  expect(reconcileResources(f.ledger, { now: f.now, probe: () => ({ status: "unknown" }) }).actions[0]?.result).toBe("unknown");
  expect(reconcileResources(f.ledger, { now: f.now - 1, probe: () => ({ status: "dead" }) }).actions[0]?.result).toBe("grace");
  expect(readdirSync(f.ledger)).toHaveLength(1);
});

test("reused resource paths, replaced parents and symlinks never authorize deletion", () => {
  const f = fixture();
  renameSync(f.target, `${f.target}-old`);
  mkdirSync(f.target, { mode: 0o700 });
  expect(reconcileResources(f.ledger, { now: f.now, probe: () => ({ status: "dead" }) }).actions[0]?.result).toBe("identity-changed");
  rmSync(f.target, { recursive: true });
  symlinkSync(`${f.target}-old`, f.target);
  expect(() => releaseResource(f.ledger, f.entry)).toThrow("identity changed");
  expect(() => registerResource(f.ledger, f.target, { kind: "tree", owner })).toThrow("private and owned");
  expect(readFileSync(join(`${f.target}-old`, "data"), "utf8")).toBe("owned");
});

test("unreadable and unknown ledgers abort before any cleanup", () => {
  const f = fixture();
  writeFileSync(join(f.ledger, "unknown"), "unknown", { mode: 0o600 });
  const report = reconcileResources(f.ledger, { now: f.now, probe: () => ({ status: "dead" }) });
  expect(report.error).toContain("unknown resource");
  expect(report.actions).toEqual([]);
  expect(readFileSync(join(f.target, "data"), "utf8")).toBe("owned");
  chmodSync(f.ledger, 0o755);
  expect(reconcileResources(f.ledger).error).toContain("unsafe resource ledger");
});

test("owner identity is revalidated before removal and release rejects changed registrations", () => {
  const f = fixture();
  let calls = 0;
  expect(
    reconcileResources(f.ledger, {
      now: f.now,
      probe: () => (++calls === 1 ? { status: "dead" } : { status: "alive", identity: owner }),
    }).actions[0]?.result,
  ).toBe("live-owner");
  expect(readdirSync(f.ledger)).toHaveLength(1);
  expect(() => releaseResource(f.ledger, { ...f.entry, scope: "changed" })).toThrow("registration changed");
  releaseResource(f.ledger, f.entry);
  expect(readdirSync(f.ledger)).toEqual([]);
});

test("canonical parent aliases and interrupted unpublished staging do not disable cleanup", () => {
  const f = fixture();
  const alias = join(f.root, "alias");
  symlinkSync(f.root, alias);
  const target = join(f.root, "file");
  writeFileSync(target, "private", { mode: 0o600 });
  const entry = registerResource(join(alias, "resources"), target, { kind: "file", owner });
  const pending = join(f.ledger, `.${entry.id}.pending`);
  writeFileSync(pending, "{", { mode: 0o600 });
  expect(reconcileResources(f.ledger, { now: entry.createdAt + 60_000, probe: () => ({ status: "dead" }) }).actions).toHaveLength(2);
  expect(readdirSync(f.ledger)).toEqual([`.${entry.id}.pending`]);
  expect(readFileSync(pending, "utf8")).toBe("{");
  chmodSync(pending, 0o644);
  expect(reconcileResources(f.ledger).error).toContain("unsafe resource staging");
});

test("resource sweeps cap destructive work and preserve later registrations", () => {
  const f = fixture();
  for (let i = 0; i < 26; i++) {
    const target = join(f.root, `file-${i}`);
    writeFileSync(target, "private", { mode: 0o600 });
    registerResource(f.ledger, target, { kind: "file", owner });
  }
  const report = reconcileResources(f.ledger, { now: Date.now() + 60_000, probe: () => ({ status: "dead" }) });
  expect(report.actions.filter((action) => action.result === "removed")).toHaveLength(25);
  expect(report.actions.filter((action) => action.result === "capped")).toHaveLength(2);
  expect(readdirSync(f.ledger)).toHaveLength(2);
});

test("replaced ledger directories cannot authorize deletion after an owner probe", () => {
  const f = fixture();
  let changed = false;
  const report = reconcileResources(f.ledger, {
    now: f.now,
    probe: () => {
      if (!changed) {
        changed = true;
        renameSync(f.ledger, `${f.ledger}-old`);
        mkdirSync(f.ledger, { mode: 0o700 });
      }
      return { status: "dead" };
    },
  });
  expect(report.error).toContain("directory changed");
  expect(readFileSync(join(f.target, "data"), "utf8")).toBe("owned");
  expect(readdirSync(`${f.ledger}-old`)).toHaveLength(1);
});
