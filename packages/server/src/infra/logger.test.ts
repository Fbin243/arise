import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileLog } from "./logger";

test("replay near EOF only reads bytes appended after the cursor", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "arise-log-read-"));
  const read = spyOn(fs, "readSync");
  const wholeFile = spyOn(fs, "readFileSync");
  try {
    const path = join(dir, "daemon.log");
    const log = new FileLog(path, { maxBytes: 16 * 1024 * 1024 });
    log.log("info", "x".repeat(8 * 1024 * 1024));
    const { cursor } = log.snapshot(0, "info");
    const offset = fs.statSync(path).size;
    log.log("info", "new café");
    const length = fs.statSync(path).size - offset;

    const replay = log.snapshot(1000, "info", cursor);
    expect(replay.entries.map((entry) => entry.msg)).toEqual(["new café"]);
    expect(replay.entries[0]?.id).toBe(replay.cursor);
    expect(wholeFile).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([, , options]) => [options?.length, options?.position])).toEqual([[length, offset]]);
  } finally {
    wholeFile.mockRestore();
    read.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a bounded tail joins UTF-8 fragments and stops after enough matching records", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "arise-log-tail-"));
  const read = spyOn(fs, "readSync");
  try {
    const path = join(dir, "daemon.log");
    const log = new FileLog(path, { maxBytes: 16 * 1024 * 1024 });
    log.log("warn", "x".repeat(8 * 1024 * 1024));
    log.log("warn", "previous match");
    log.log("info", "lower level");
    const latest = `é${"z".repeat(64 * 1024 - Buffer.byteLength('é"}') + 1)}`;
    fs.appendFileSync(path, JSON.stringify({ level: "warn", ts: 100, msg: latest }));

    const { entries, cursor } = log.snapshot(2, "warn");
    expect(entries.map((entry) => entry.msg)).toEqual(["previous match", latest]);
    expect(entries.at(-1)?.id).toBe(cursor);
    expect(read.mock.calls.map(([, , options]) => options?.length)).toEqual([64 * 1024, 64 * 1024]);
  } finally {
    read.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
