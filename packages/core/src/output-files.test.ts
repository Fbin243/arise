import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OutputFiles, outputSummary } from "./output-files.js";
import { Lifecycle } from "./lifecycle.js";
import { Store } from "./store/index.js";

const roots: string[] = [];
function root() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "arise-output-")));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("summaries preserve boundaries and report the original UTF-16 length within the limit", () => {
  for (const n of [0, 2001, 3999, 4000]) expect(outputSummary("a".repeat(n))).toBe("a".repeat(n));
  for (const text of ["a".repeat(4001), `${"🙂漢".repeat(4000)}TAIL`]) {
    const summary = outputSummary(text);
    expect(summary.length).toBeLessThanOrEqual(4000);
    expect(summary).toEndWith(`... (truncated, ${String(text.length)} chars)`);
    expect(summary).not.toContain("\ufffd");
  }
  const split = `${"a".repeat(3971)}🙂${"x".repeat(50)}`;
  expect(outputSummary(split)).not.toMatch(/[\ud800-\udbff]\.\.\./u);
});

test("publishes immutable restricted files and reads exact Unicode after restart", () => {
  const home = root();
  const files = new OutputFiles(home);
  const text = `${"🙂漢\n".repeat(3000)}TAIL`;
  const first = files.project("q", text);
  const second = files.project("q", `${text}NEXT`);
  expect(first.file).not.toBe(second.file);
  expect(first.chars).toBe(text.length);
  expect(statSync(first.file ?? "").mode & 0o777).toBe(0o600);
  expect(statSync(join(home, "quests/q/outputs")).mode & 0o777).toBe(0o700);
  expect(new OutputFiles(home).read("q", first.file ?? "")).toBe(text);
  expect(files.project("q", "short")).toEqual({ detail: "short", file: null, chars: null });
  expect(files.project("q", null)).toEqual({ detail: null, file: null, chars: null });
  expect(files.project("q", "x".repeat(4000)).file).toBeNull();
  const boundary = files.project("q", "x".repeat(4001));
  expect(boundary.file).not.toBeNull();
  expect(files.read("q", boundary.file ?? "")).toBe("x".repeat(4001));
});

test("rejects missing home, invalid ownership, symlink files and directory escapes", () => {
  const home = root();
  const files = new OutputFiles(home);
  const text = "x".repeat(11000);
  expect(() => new OutputFiles(null).project("q", text)).toThrow("absolute daemon home");
  expect(() => new OutputFiles(".").project("q", text)).toThrow("absolute daemon home");
  expect(() => files.project("../q", text)).toThrow("invalid output owner");
  const file = files.project("q", text).file ?? "";
  expect(() => files.read("other", file)).toThrow();
  expect(() => files.read("q", join(home, "secret"))).toThrow("ownership mismatch");
  unlinkSync(file);
  const secret = join(home, "secret");
  writeFileSync(secret, "secret");
  symlinkSync(secret, file);
  expect(() => files.read("q", file)).toThrow();
  const other = root();
  symlinkSync(other, join(home, "quests/escaped"));
  expect(() => files.project("escaped", text)).toThrow("unsafe output directory");
});

test("failed publication rolls back state and never commits an unrecoverable summary", () => {
  const home = root();
  writeFileSync(join(home, "quests"), "not a directory");
  const store = new Store();
  try {
    const life = new Lifecycle(store, new OutputFiles(home));
    const q = life.createQuest(null, "test", "p");
    life.machine.step(q, "s", { type: "ready" });
    life.machine.step(q, "s", { type: "start" });
    expect(() => life.machine.step(q, "s", { type: "outcome", kind: "success", detail: "x".repeat(11000) })).toThrow();
    expect(life.machine.state(q, "s")).toBe("running");
    expect(store.steps.list(q)[0]?.detail).toBeNull();
  } finally {
    store.close();
  }
});

test("outcomes, errors, timeouts and decisions all persist recoverable detail outside workspaces", () => {
  const home = root();
  const workspace = root();
  const store = new Store();
  const text = `${"漢🙂".repeat(3000)}TAIL`;
  const life = new Lifecycle(store, new OutputFiles(home));
  const events = [
    { type: "outcome", kind: "fail", detail: text },
    { type: "outcome", kind: "revise", detail: text },
    { type: "failure", error: { kind: "fatal", message: text, retryable: false } },
    { type: "timeout", detail: text },
    { type: "decided", verdict: "success", detail: text },
  ] as const;
  try {
    for (const [index, event] of events.entries()) {
      const q = life.createQuest(null, "test", "p");
      life.setWorkspace(q, workspace);
      life.machine.step(q, "s", { type: "ready" });
      life.machine.step(q, "s", { type: "start" });
      if (event.type === "decided") life.machine.step(q, "s", { type: "outcome", kind: "halt", detail: "wait" });
      life.machine.step(q, "s", event);
      const row = store.steps.list(q)[0];
      expect(row?.detail).toBe(outputSummary(text));
      expect(row?.output_file).toStartWith(join(home, "quests", q, "outputs"));
      if (index === events.length - 1) rmSync(workspace, { recursive: true, force: true });
      expect(new OutputFiles(home).read(q, row?.output_file ?? "")).toBe(text);
    }
  } finally {
    store.close();
  }
});

test("persisted references survive reopen, reset, rerun and short replacements", () => {
  const home = root();
  const db = join(home, "state.sqlite");
  let store = new Store(db);
  let life = new Lifecycle(store, new OutputFiles(home));
  const q = life.createQuest(null, "test", "p");
  life.machine.step(q, "s", { type: "ready" });
  life.machine.step(q, "s", { type: "start" });
  const text = `${"x".repeat(11000)}TAIL`;
  life.machine.step(q, "s", { type: "outcome", kind: "halt", detail: text });
  const file = store.steps.list(q)[0]?.output_file ?? "";
  store.close();
  store = new Store(db);
  life = new Lifecycle(store, new OutputFiles(home));
  try {
    expect(store.steps.list(q)[0]?.detail).toBe(outputSummary(text));
    expect(life.outputFiles.read(q, file)).toBe(text);
    life.machine.step(q, "s", { type: "decided", verdict: "rerun", detail: "" });
    expect(store.steps.list(q)[0]?.output_file).toBeNull();
    life.machine.step(q, "s", { type: "start" });
    life.machine.step(q, "s", { type: "outcome", kind: "success", detail: text });
    expect(store.steps.list(q)[0]?.output_file).not.toBe(file);
    life.machine.step(q, "s", { type: "reset", cause: "restart" });
    expect(store.steps.list(q)[0]?.output_file).toBeNull();
    life.machine.step(q, "s", { type: "ready" });
    life.machine.step(q, "s", { type: "start" });
    life.machine.step(q, "s", { type: "outcome", kind: "success", detail: "short" });
    expect(store.steps.list(q)[0]?.output_file).toBeNull();
    expect(readFileSync(file, "utf8")).toBe(text);
  } finally {
    store.close();
  }
});
