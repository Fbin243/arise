import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { defineCommand, runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { questWorkdirCommands } from "./workdir-command.js";

let status = 200;
let response: unknown = { ok: true };
const calls: { url: string; method: string; body: unknown }[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:19873" });
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-token",
    async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      return Response.json(response, { status });
    },
  ),
});
const command = defineCommand({ subCommands: questWorkdirCommands(client) });
const base = `${connection.baseUrl}/api/quests/q1/workdir`;
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeEach(() => {
  status = 200;
  response = { ok: true };
  calls.length = 0;
  log = spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  log.mockRestore();
});

test("reads map onto the workdir routes", async () => {
  await runCommand(command, { rawArgs: ["changes", "q1"] });
  await runCommand(command, { rawArgs: ["tree", "q1", "--path", "src"] });
  await runCommand(command, { rawArgs: ["diff", "q1", "--path", "a.ts", "--from", "b.ts", "--context", "5", "--ws"] });
  await runCommand(command, { rawArgs: ["file", "q1", "--path", "a.ts", "--rev", "base"] });
  await runCommand(command, { rawArgs: ["snapshots", "q1"] });
  expect(calls.map((call) => call.url)).toEqual([
    `${base}/changes`,
    `${base}/tree?path=src`,
    `${base}/diff?path=a.ts&ws=1&from=b.ts&context=5`,
    `${base}/file?path=a.ts&rev=base`,
    `${base}/snapshots`,
  ]);
  expect(log).toHaveBeenCalledTimes(5);
});

test("saved ranges, patch export and editor links preserve their arguments", async () => {
  await runCommand(command, { rawArgs: ["changes", "q1", "--range", "r"] });
  await runCommand(command, { rawArgs: ["diff", "q1", "--path", "a", "--range", "r"] });
  await runCommand(command, { rawArgs: ["file", "q1", "--path", "a", "--range", "r"] });
  await runCommand(command, { rawArgs: ["ranges", "q1"] });
  await runCommand(command, { rawArgs: ["patch", "q1", "--path", "a", "--range", "r"] });
  await runCommand(command, { rawArgs: ["editor", "q1", "--path", "a b.ts"] });
  expect(calls.map((call) => new URL(call.url).pathname)).toEqual(
    ["changes", "diff", "file", "ranges", "patch", "editor"].map((name) => `/api/quests/q1/workdir/${name}`),
  );
  expect(calls.slice(0, 3).every((call) => new URL(call.url).searchParams.get("range") === "r")).toBe(true);
  expect(calls[4]?.url).toBe(`${base}/patch?path=a&range=r`);
  expect(calls[5]?.body).toEqual({ path: "a b.ts" });
});

test("rejects invalid options before calling the daemon", async () => {
  await expect(runCommand(command, { rawArgs: ["diff", "q1", "--path", "a", "--context", "99"] })).rejects.toMatchObject({
    code: "INVALID_ARGUMENT",
  });
  await expect(runCommand(command, { rawArgs: ["file", "q1", "--path", "a", "--rev", "old"] })).rejects.toMatchObject({
    code: "INVALID_ARGUMENT",
  });
  await expect(runCommand(command, { rawArgs: ["revert", "q1", "--to", "later", "--path", "a"] })).rejects.toMatchObject({
    code: "INVALID_ARGUMENT",
  });
  await expect(runCommand(command, { rawArgs: ["revert", "q1"] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  expect(calls).toHaveLength(0);
});

test("revert sends files, hunks and flags", async () => {
  response = { ok: true, snapshot: "s", paths: ["a.ts"] };
  await runCommand(command, {
    rawArgs: ["revert", "q1", "--path", "a.ts, b.ts", "--hunks", "h1,h2", "--context", "2", "--notify", "--yes"],
  });
  expect(calls[0]).toEqual({
    url: `${base}/revert`,
    method: "POST",
    body: { files: [{ path: "a.ts" }, { path: "b.ts" }], to: "base", hunks: ["h1", "h2"], context: 2, notify: true, confirm: true },
  });
});

test("revert reads a full body from a file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "arise-workdir-cli-"));
  try {
    const body = { files: [{ path: "new.ts", from: "old.ts" }], to: "head" };
    const path = join(dir, "revert.json");
    await writeFile(path, JSON.stringify(body));
    await runCommand(command, { rawArgs: ["revert", "q1", "--input", path] });
    expect(calls[0]?.body).toEqual(body);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("explains refusals", async () => {
  status = 409;
  response = { needsConfirm: true, deletes: ["a.ts", "b.ts"] };
  await expect(runCommand(command, { rawArgs: ["revert", "q1", "--path", "a.ts"] })).rejects.toMatchObject({
    code: "NEEDS_CONFIRM",
    message: "restoring deletes a.ts, b.ts; rerun with --yes",
  });
  response = { needsPause: true, error: "pause the quest before undoing" };
  await expect(runCommand(command, { rawArgs: ["undo", "q1", "--snapshot", "s"] })).rejects.toMatchObject({
    code: "NEEDS_PAUSE",
    message: "pause the quest before undoing; run arise pause first",
  });
  response = { stale: true, error: "the diff changed; reload it" };
  await expect(runCommand(command, { rawArgs: ["revert", "q1", "--path", "a.ts", "--hunks", "h"] })).rejects.toMatchObject({
    code: "CONFLICT",
    message: "the diff changed; reload it",
  });
  status = 500;
  response = { error: "boom" };
  await expect(runCommand(command, { rawArgs: ["undo", "q1", "--snapshot", "s"] })).rejects.toThrow("boom");
});

test("undo sends the snapshot and notify flag", async () => {
  await runCommand(command, { rawArgs: ["undo", "q1", "--snapshot", "s", "--notify"] });
  expect(calls[0]).toEqual({ url: `${base}/undo`, method: "POST", body: { snapshot: "s", notify: true } });
});
