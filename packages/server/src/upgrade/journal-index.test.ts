import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal, type JournalEvent, journalDir } from "./journal.js";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixture(count = 10_000): { journal: Journal; file: string } {
  const home = mkdtempSync(join(tmpdir(), "arise-journal-index-"));
  homes.push(home);
  const journal = new Journal(journalDir(home, "operation"));
  const first = journal.append("inspected", { target: "2.0.0" });
  let prev = first.digest;
  const lines: string[] = [];
  for (let seq = 2; seq <= count; seq++) {
    const data = { current: seq };
    const digest = createHash("sha256")
      .update(`${prev}\n${String(seq)}\n1\nprogress\n${JSON.stringify(data)}`)
      .digest("hex");
    lines.push(JSON.stringify({ seq, at: 1, type: "progress", data, prev, digest }));
    prev = digest;
  }
  const file = join(journal.dir, "journal.jsonl");
  if (lines.length > 0) appendFileSync(file, `${lines.join("\n")}\n`);
  return { journal, file };
}

test("10k warm projections and replay do no historical parse or projection work", () => {
  const { journal } = fixture();
  expect(journal.projection()).toMatchObject({ state: "inspected", seq: 10_000 });
  const before = journal.readWork();
  for (let i = 0; i < 100; i++) {
    expect(new Journal(journal.dir).projection().seq).toBe(10_000);
    expect(journal.replay(0, 25)).toMatchObject({ gap: true });
    expect(journal.replay(9995).events).toHaveLength(5);
  }
  expect(journal.readWork()).toEqual(before);
  journal.append("staged");
  expect(journal.readWork()).toEqual({ bytes: before.bytes, parsed: before.parsed, projected: before.projected + 1 });
  expect(journal.replay(10_000)).toMatchObject({ gap: false, events: [{ seq: 10_001, type: "staged" }] });
});

test("snapshot and bounded replay mutations cannot poison cached verification or projection", () => {
  const { journal } = fixture(5);
  const before = journal.projection();
  const event = journal.replay(0).events[0];
  if (event !== undefined) event.data["target"] = "tampered";
  const first = journal.first();
  if (first !== undefined) first.digest = "bad";
  const target = before.last("inspected");
  if (target !== undefined) target["target"] = "bad";
  before.warnings.push("bad");
  expect(journal.first()?.data["target"]).toBe("2.0.0");
  expect(journal.projection().warnings).toEqual([]);
  expect(journal.append("staged").seq).toBe(6);
  expect(before.has("staged")).toBe(false);
  expect(() => journal.replay(-1)).toThrow("bounds");
  expect(() => journal.replay(0, 501)).toThrow("bounds");
  expect(() => journal.replay(0, 0)).toThrow("bounds");
});

test("external appends verify the old byte prefix but parse and project only the changed suffix", () => {
  const { journal, file } = fixture();
  expect(journal.projection().seq).toBe(10_000);
  const before = journal.readWork();
  const prev = journal.replay(9999).events[0]?.digest ?? "";
  const data = { phase: "external" };
  const digest = createHash("sha256")
    .update(`${prev}\n10001\n1\nstaged\n${JSON.stringify(data)}`)
    .digest("hex");
  appendFileSync(file, `${JSON.stringify({ seq: 10001, at: 1, type: "staged", data, prev, digest })}\n`);
  expect(journal.projection()).toMatchObject({ state: "staged", seq: 10_001 });
  const after = journal.readWork();
  expect(after.parsed - before.parsed).toBe(1);
  expect(after.projected - before.projected).toBe(1);
  expect(after.bytes - before.bytes).toBe(readFileSync(file).length);
});

test("an externally completed torn line is verified once and becomes visible only after its newline", () => {
  const { journal, file } = fixture(1);
  const prev = journal.first()?.digest ?? "";
  const digest = createHash("sha256").update(`${prev}\n2\n1\nstaged\n{}`).digest("hex");
  const encoded = `${JSON.stringify({ seq: 2, at: 1, type: "staged", data: {}, prev, digest })}\n`;
  appendFileSync(file, encoded.slice(0, 20));
  expect(journal.projection().seq).toBe(1);
  const before = journal.readWork();
  appendFileSync(file, encoded.slice(20));
  expect(journal.projection()).toMatchObject({ state: "staged", seq: 2 });
  expect(journal.readWork().parsed - before.parsed).toBe(1);
  expect(journal.append("draining").seq).toBe(3);
});

test("external appends, replacement, truncate and torn tails reconcile without stale state", () => {
  const { journal, file } = fixture(10);
  expect(journal.projection().seq).toBe(10);
  const prefix = readFileSync(file, "utf8").split("\n")[0] ?? "";
  truncateSync(file, Buffer.byteLength(`${prefix}\n`));
  expect(journal.projection().seq).toBe(1);
  appendFileSync(file, '{"seq":2');
  expect(journal.projection().seq).toBe(1);
  expect(journal.append("staged").seq).toBe(2);
  const valid = readFileSync(file, "utf8");
  writeFileSync(`${file}.replacement`, `${prefix}\n`);
  renameSync(`${file}.replacement`, file);
  expect(journal.projection().seq).toBe(1);
  writeFileSync(file, valid);
  expect(journal.projection().seq).toBe(2);
});

test("prefix corruption plus an external append never reuses a trusted prefix", () => {
  const { journal, file } = fixture(100);
  expect(journal.projection().seq).toBe(100);
  const text = readFileSync(file, "utf8");
  writeFileSync(file, `${text.replace("2.0.0", "9.0.0")}\n`);
  expect(() => journal.projection()).toThrow("digest mismatch");
  expect(() => journal.replay(99)).toThrow("digest mismatch");
  writeFileSync(file, text);
  expect(journal.projection().seq).toBe(100);
});

test("warnings and replay exposure remain bounded for a large warning history", () => {
  const { journal, file } = fixture(1);
  let prev = journal.first()?.digest ?? "";
  const lines: string[] = [];
  for (let seq = 2; seq <= 10_000; seq++) {
    const data = { warning: String(seq) };
    const digest = createHash("sha256")
      .update(`${prev}\n${String(seq)}\n1\nnote\n${JSON.stringify(data)}`)
      .digest("hex");
    const event: JournalEvent = { seq, at: 1, type: "note", data, prev, digest };
    lines.push(JSON.stringify(event));
    prev = digest;
  }
  appendFileSync(file, `${lines.join("\n")}\n`);
  expect(journal.projection().warnings).toHaveLength(500);
  expect(journal.projection().warnings.at(-1)).toBe("10000");
  expect(journal.replay(0).events).toHaveLength(500);
});

test("event count and storage limits apply to cold reads and incremental appends", () => {
  const atLimit = fixture(20_000);
  expect(atLimit.journal.projection().seq).toBe(20_000);
  expect(() => atLimit.journal.append("staged")).toThrow("limit exceeded");
  const tooMany = fixture(20_001);
  expect(() => tooMany.journal.projection()).toThrow("limit exceeded");
  const tooLarge = fixture(1);
  truncateSync(tooLarge.file, 8 * 1024 * 1024 + 1);
  expect(() => tooLarge.journal.projection()).toThrow("supported size");
});

test("malformed complete records fail closed and mutable append inputs are detached", () => {
  const { journal, file } = fixture(1);
  const data = { nested: { value: "keep" } };
  const appended = journal.append("note", data);
  data.nested.value = "changed";
  appended.data["nested"] = {};
  expect(journal.projection().last("note")).toEqual({ nested: { value: "keep" } });
  const text = readFileSync(file, "utf8");
  appendFileSync(file, '{"seq":3,"data":null}\n');
  expect(() => journal.projection()).toThrow();
  writeFileSync(file, text);
  expect(journal.projection().seq).toBe(2);
  const invalidClock = new Journal(journal.dir, () => Number.NaN);
  expect(() => invalidClock.append("staged")).toThrow();
  expect(readFileSync(file, "utf8")).toBe(text);
});
