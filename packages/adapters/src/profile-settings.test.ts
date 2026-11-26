import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileProfileSettings, memoryProfileSettings } from "./profile-settings.js";

const dirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-settings-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the memory store defaults to off and keeps what is written", () => {
  const store = memoryProfileSettings();
  expect(store.read()).toEqual({ autoSwitch: false });
  expect(store.write({ autoSwitch: true })).toEqual({ autoSwitch: true });
  expect(store.read()).toEqual({ autoSwitch: true });
});

test("the file store persists across instances, creates its directory and leaves no staging file", () => {
  const file = join(scratch(), "state", "profile-settings.json");
  const store = fileProfileSettings(file);
  expect(store.read()).toEqual({ autoSwitch: false });
  expect(store.write({ autoSwitch: true })).toEqual({ autoSwitch: true });
  expect(fileProfileSettings(file).read()).toEqual({ autoSwitch: true });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ autoSwitch: true });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(existsSync(`${file}.${process.pid}.tmp`)).toBe(false);
  store.write({ autoSwitch: false });
  expect(fileProfileSettings(file).read()).toEqual({ autoSwitch: false });
});

test("corrupt or unexpected files fall back to off", () => {
  const file = join(scratch(), "settings.json");
  const store = fileProfileSettings(file);
  for (const text of ["{not json", "null", "[]", '{"autoSwitch":"yes"}', "42"]) {
    writeFileSync(file, text);
    expect(store.read()).toEqual({ autoSwitch: false });
  }
  writeFileSync(file, '{"autoSwitch":true}');
  expect(store.read()).toEqual({ autoSwitch: true });
});
