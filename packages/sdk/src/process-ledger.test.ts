import { expect, test } from "bun:test";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProcessLedger } from "./process-ledger.js";

const owner = { pid: 101, startId: "owner", groupId: 100 };
const child = { pid: 202, startId: "child", groupId: 202 };

function directory(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "arise-ledger-")));
}

test("durably stores only identities in a private directory and removes an exact record", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(join(root, "ledger"), true);
    const entry = ledger.register(owner, child);
    expect(ledger.read()).toEqual([entry]);
    expect(lstatSync(ledger.root).mode & 0o777).toBe(0o700);
    const path = join(ledger.root, `${entry.id}.json`);
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8"))).sort()).toEqual(["createdAt", "id", "owner", "process", "version"]);
    ledger.remove(entry);
    expect(ledger.read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects unsafe directory modes, symlinks and non-leader registrations", () => {
  const root = directory();
  try {
    chmodSync(root, 0o755);
    expect(() => openProcessLedger(root)).toThrow("unsafe");
    chmodSync(root, 0o700);
    symlinkSync(root, join(root, "link"));
    expect(() => openProcessLedger(join(root, "link"))).toThrow("unsafe");
    const ledger = openProcessLedger(join(root, "ledger"), true);
    expect(() => ledger.register(owner, { ...child, groupId: 999 })).toThrow("lead");
    expect(readdirSync(ledger.root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("corruption, unknown versions and unsafe entries fail closed without rewriting", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const entry = ledger.register(owner, child);
    const path = join(root, `${entry.id}.json`);
    for (const content of ["{", JSON.stringify({ ...entry, version: 2 }), JSON.stringify({ ...entry, extra: true })]) {
      writeFileSync(path, content);
      expect(() => ledger.read()).toThrow();
      expect(readFileSync(path, "utf8")).toBe(content);
    }
    writeFileSync(path, JSON.stringify(entry));
    chmodSync(path, 0o644);
    expect(() => ledger.read()).toThrow("unsafe");
    chmodSync(path, 0o600);
    expect(() => ledger.remove({ ...entry, createdAt: entry.createdAt + 1 })).toThrow("changed");
    expect(ledger.read()).toEqual([entry]);
    writeFileSync(join(root, "unknown"), "untouched");
    expect(() => ledger.read()).toThrow("unknown");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects hard-linked, oversized and identity-mismatched records", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const entry = ledger.register(owner, child);
    const path = join(root, `${entry.id}.json`);
    const alias = join(root, "alias");
    linkSync(path, alias);
    expect(() => ledger.read()).toThrow();
    unlinkSync(alias);
    writeFileSync(path, " ".repeat(4097));
    expect(() => ledger.read()).toThrow("unsafe");
    writeFileSync(path, JSON.stringify({ ...entry, process: { ...child, groupId: 999 } }));
    expect(() => ledger.read()).toThrow("identity mismatch");
    writeFileSync(path, JSON.stringify({ ...entry, id: "e16b4412-fc18-47c5-b118-a2534b00407f" }));
    expect(() => ledger.read()).toThrow("identity mismatch");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pins the directory identity and refuses a replacement at the same path", () => {
  const root = directory();
  try {
    const path = join(root, "ledger");
    const ledger = openProcessLedger(path, true);
    const entry = ledger.register(owner, child);
    renameSync(path, join(root, "original"));
    openProcessLedger(path, true);
    expect(() => ledger.read()).toThrow("directory changed");
    expect(() => ledger.register(owner, child)).toThrow("directory changed");
    expect(() => ledger.remove(entry)).toThrow("directory changed");
    expect(openProcessLedger(join(root, "original")).read()).toEqual([entry]);
    expect(openProcessLedger(path).read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
