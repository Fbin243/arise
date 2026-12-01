import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal, JournalCorrupt, journalDir, listOperations, project, readEvents, unfinishedOperation } from "./journal.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-journal-"));
  dirs.push(dir);
  return dir;
}

describe("Journal", () => {
  test("untrusted operation ids and symlinked journal files cannot escape the operation", () => {
    const h = home();
    const marker = join(h, "marker");
    writeFileSync(marker, "keep");
    for (const id of ["", ".", "..", "../outside", "/absolute"]) expect(() => journalDir(h, id)).toThrow();
    const dir = journalDir(h, "op1");
    mkdirSync(dir, { recursive: true });
    symlinkSync(marker, join(dir, "journal.jsonl"));
    expect(() => new Journal(dir).append("inspected")).toThrow("symlink");
    expect(readFileSync(marker, "utf8")).toBe("keep");
  });

  test("events form a hash chain with increasing sequence numbers", () => {
    const j = new Journal(journalDir(home(), "op1"), () => 5);
    j.append("inspected", { target: "1.1.0" });
    j.append("staged");
    const events = j.events();
    expect(events.map((e) => e.seq)).toEqual([1, 2]);
    expect(events[1]?.prev).toBe(events[0]?.digest ?? "");
    expect(events[0]?.at).toBe(5);
  });

  test("concurrent or orphaned append ownership fails closed without corrupting the chain", () => {
    const dir = journalDir(home(), "op1");
    const journal = new Journal(dir);
    journal.append("inspected");
    writeFileSync(join(dir, "append.lock"), "another writer", { flag: "wx", mode: 0o600 });
    expect(() => journal.append("staged")).toThrow();
    expect(journal.events().map((event) => event.type)).toEqual(["inspected"]);
    expect(readFileSync(join(dir, "append.lock"), "utf8")).toBe("another writer");
  });

  test("oversized event payloads are refused before writing", () => {
    const journal = new Journal(journalDir(home(), "op1"));
    expect(() => journal.append("progress", { text: "x".repeat(65537) })).toThrow("limit exceeded");
    expect(journal.events()).toEqual([]);
    expect(journal.append("inspected").seq).toBe(1);
  });

  test("tampering with any event breaks verification", () => {
    const dir = journalDir(home(), "op1");
    const j = new Journal(dir);
    j.append("inspected");
    j.append("staged");
    const file = join(dir, "journal.jsonl");
    writeFileSync(file, readFileSync(file, "utf8").replace("inspected", "committed"));
    expect(() => readEvents(dir)).toThrow(JournalCorrupt);
  });

  test("dropping a middle event breaks the chain", () => {
    const dir = journalDir(home(), "op1");
    const j = new Journal(dir);
    j.append("inspected");
    j.append("staged");
    j.append("draining");
    const file = join(dir, "journal.jsonl");
    const lines = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l !== "");
    writeFileSync(file, `${lines[0]}\n${lines[2]}\n`);
    expect(() => readEvents(dir)).toThrow("chain breaks");
  });

  test("a torn final line from a crash is ignored and repaired on the next append", () => {
    const dir = journalDir(home(), "op1");
    const j = new Journal(dir);
    j.append("inspected");
    appendFileSync(join(dir, "journal.jsonl"), '{"seq":2,"at":1,"ty');
    expect(j.events()).toHaveLength(1);
    j.append("staged");
    expect(j.events().map((e) => e.type)).toEqual(["inspected", "staged"]);
  });

  test("a missing journal is empty", () => {
    expect(readEvents(join(home(), "none"))).toEqual([]);
    expect(project([]).state).toBe("empty");
  });
});

describe("project", () => {
  function events(...types: Parameters<Journal["append"]>[0][]) {
    const j = new Journal(journalDir(home(), "p"));
    for (const type of types) j.append(type, type === "aborted" ? { code: "drain-timeout", message: "work did not finish" } : {});
    return j.events();
  }

  test("the state is the last meaningful event and progress never changes it", () => {
    const p = project(events("inspected", "staged", "draining", "progress", "note"));
    expect(p).toMatchObject({ state: "draining", outcome: null, seq: 5 });
    expect(p.has("staged")).toBe(true);
    expect(p.has("committed")).toBe(false);
    expect(p.last("staged")).toEqual({});
  });

  test("terminal outcomes and errors are derived", () => {
    expect(project(events("inspected", "committed"))).toMatchObject({ outcome: "committed", error: null });
    expect(project(events("inspected", "aborted"))).toMatchObject({ outcome: "aborted", error: { code: "drain-timeout" } });
    expect(project(events("inspected", "rolling-back", "rolled-back")).outcome).toBe("rolled-back");
    expect(project(events("inspected", "recovery-required")).outcome).toBe("recovery-required");
  });
});

describe("operations", () => {
  test("lists operations and finds the unfinished or recovery-required one", () => {
    const h = home();
    new Journal(journalDir(h, "a")).append("committed");
    new Journal(journalDir(h, "b")).append("inspected");
    expect(listOperations(h)).toEqual(["a", "b"]);
    expect(unfinishedOperation(h)?.id).toBe("b");
    new Journal(journalDir(h, "b")).append("aborted");
    expect(unfinishedOperation(h)).toBeUndefined();
    new Journal(journalDir(h, "c")).append("recovery-required");
    expect(unfinishedOperation(h)?.id).toBe("c");
    expect(listOperations(join(h, "nowhere"))).toEqual([]);
  });
});
