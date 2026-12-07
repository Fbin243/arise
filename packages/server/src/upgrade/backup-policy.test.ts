import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Store } from "@arise/core";
import { createSnapshot, readManifest, restoreSnapshot, verifySnapshot } from "./backup.js";
import { restoredHomeMatches } from "./restore-proof.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "arise-backup-policy-"));
  roots.push(home);
  new Store(join(home, "arise.db")).close();
  put(home, "config.yaml", "original config");
  put(home, "state/api-token", "original token");
  put(home, "pipelines/custom.yaml", "original pipeline");
  return home;
}

function put(home: string, rel: string, text: string) {
  const path = join(home, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}

test("snapshot and rollback leave excluded data in place, including candidate-created files", () => {
  const home = fixture();
  const omitted = [
    "runtime/opencode/data/session.db",
    "chrome/teams-watch/Default/Cookies",
    "brainstorm/runs/run/source/app.ts",
    "workspaces/q/scratch",
    "cron/output/job.log",
    "logs/daemon.log",
    "unknown/custom",
    "arise.db.bak-old",
  ];
  for (const rel of omitted) put(home, rel, "before upgrade");
  put(home, "runtime/opencode/.arise-upgrade.lock", "not inspected");
  const copied: string[] = [];
  const { dir, manifest } = createSnapshot(home, "scoped", {
    now: () => 1,
    copy: (from, to) => {
      copied.push(from);
      copyFileSync(from, to);
    },
  });
  expect(manifest.files.map((file) => file.rel).sort()).toEqual(["arise.db", "config.yaml", "pipelines/custom.yaml", "state/api-token"]);
  expect(copied.sort()).toEqual(manifest.files.map((file) => join(home, file.rel)).sort());
  for (const rel of omitted) put(home, rel, "external update");
  put(home, "brainstorm/runs/new/source/app.ts", "new external file");
  const inodes = omitted.map((rel) => lstatSync(join(home, rel)).ino);
  put(home, "config.yaml", "candidate config");
  put(home, "state/new-file", "candidate state");
  restoreSnapshot(home, dir, join(dir, "failed"));
  expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe("original config");
  expect(existsSync(join(home, "state/new-file"))).toBe(false);
  expect(omitted.map((rel) => readFileSync(join(home, rel), "utf8"))).toEqual(omitted.map(() => "external update"));
  expect(omitted.map((rel) => lstatSync(join(home, rel)).ino)).toEqual(inodes);
  expect(readFileSync(join(home, "brainstorm/runs/new/source/app.ts"), "utf8")).toBe("new external file");
  expect(restoredHomeMatches(home, dir)).toBe(true);
  put(home, "state/api-token", "wrong token");
  expect(restoredHomeMatches(home, dir)).toBe(false);
});

test("schema-one snapshots retain their original broad rollback scope", () => {
  const home = fixture();
  const { dir, manifest } = createSnapshot(home, "legacy");
  const rel = "runtime/opencode/data/session.db";
  const content = "legacy runtime state";
  put(dir, `tree/${rel}`, content);
  const legacy = {
    ...manifest,
    schema: 1,
    dirs: [...manifest.dirs, "runtime", "runtime/opencode", "runtime/opencode/data"],
    files: [...manifest.files, { rel, size: content.length, sha256: createHash("sha256").update(content).digest("hex"), mode: 0o600 }],
  };
  put(dir, "manifest.json", JSON.stringify(legacy));
  put(home, rel, "candidate runtime");
  put(home, "legacy-extra", "candidate extra");
  expect(readManifest(dir).schema).toBe(1);
  expect(verifySnapshot(dir)).toEqual([]);
  restoreSnapshot(home, dir, join(dir, "failed"));
  expect(readFileSync(join(home, rel), "utf8")).toBe(content);
  expect(readFileSync(join(dir, "failed/tree", rel), "utf8")).toBe("candidate runtime");
  expect(existsSync(join(home, "legacy-extra"))).toBe(false);
  expect(restoredHomeMatches(home, dir)).toBe(true);
});

test("scoped manifests cannot opt external runtime or unknown paths into restoration", () => {
  const home = fixture();
  const { dir, manifest } = createSnapshot(home, "scoped");
  for (const rel of ["runtime/opencode", "chrome", "brainstorm", "unknown", "cron/output", "backups"]) {
    put(dir, "manifest.json", JSON.stringify({ ...manifest, dirs: [...manifest.dirs, rel] }));
    expect(() => restoreSnapshot(home, dir, join(dir, "failed"))).toThrow("excluded");
    expect(existsSync(join(dir, "failed"))).toBe(false);
    expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe("original config");
  }
});

test("resumed restore ledgers cannot move files outside the snapshot scope", () => {
  const home = fixture();
  put(home, "runtime/opencode/data/session.db", "external state");
  const { dir } = createSnapshot(home, "scoped");
  expect(() =>
    restoreSnapshot(home, dir, join(dir, "failed"), {
      checkpoint: () => {
        throw new Error("interrupted");
      },
    }),
  ).toThrow("interrupted");
  const path = join(dir, "failed/restore-ledger.json");
  const ledger = JSON.parse(readFileSync(path, "utf8"));
  ledger.files.push({ ...ledger.files[0], rel: "runtime/opencode/data/session.db" });
  put(dir, "failed/restore-ledger.json", JSON.stringify(ledger));
  expect(() => restoreSnapshot(home, dir, join(dir, "failed"))).toThrow("excluded");
  expect(readFileSync(join(home, "runtime/opencode/data/session.db"), "utf8")).toBe("external state");
});
