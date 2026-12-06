import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const entries = [{ text: "first" }, { text: "second" }, { text: "latest" }];
const requests: string[] = [];
const home = mkdtempSync(join(tmpdir(), "arise-cli-options-"));
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/api/logs") {
      const tail = Number(url.searchParams.get("tail"));
      return Response.json({ entries: entries.slice(-tail) });
    }
    if (url.pathname === "/api/logs/stream") {
      return new Response('event: log\ndata: {"text":"latest"}\n\n', {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return Response.json({ id: "fixture", items: [] });
  },
});

afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function run(...args: string[]) {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), ...args], {
    env: {
      HOME: home,
      ARISE_HOME: home,
      ARISE_API_URL: server.url.origin,
      ARISE_API_TOKEN: "fixture-local-token",
      ARISE_TUNNEL: "none",
      PATH: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test.each([
  [["version", "--unknown-qa-option"], "--unknown-qa-option"],
  [["logs", "--taill=1"], "--taill"],
  [["logs", "stream", "--follow", "--tail=1"], "--tail"],
  [["quest", "activity", "fixture", "--limitt=secret-fixture"], "--limitt"],
  [["quest", "forms", "list", "fixture", "--sesssion=secret-fixture"], "--sesssion"],
  [["quest", "--_"], "--_"],
  [["version", "--unknown-qa-option", "--help"], "--unknown-qa-option"],
  [["logs", "--taill=1", "-h"], "--taill"],
  [["logs", "--timeout", "--taill=1"], "--taill"],
  [["logs", "--timeout", "--=fixture-value"], "--"],
  [["logs", "--=fixture-value"], "--"],
  [["logs", "--level", "--taill=1", "--level=info"], "--taill"],
  [["logs", "--timeout", "--taill=1", "--help"], "--taill"],
  [["logs", "--tail", "--taill=1", "--tail=1"], "--taill"],
  [["logs", "--maxEvents", "--taill=1", "--max-events=1"], "--taill"],
  [["logs", "stream", "--follow", "--timeout", "--taill=1", "--timeout=1"], "--taill"],
  [["metrics", "--format", "--formatt=prometheus", "--format=json"], "--formatt"],
  [["--bogus", "version"], "--bogus"],
  [["version", "-x"], "-x"],
] as const)("rejects %j without running the command", async (args, option) => {
  const before = requests.length;
  const json = await run(...args, "--json");
  const text = await run(...args);
  expect({ json, text, requests: requests.slice(before) }).toEqual({
    json: {
      exitCode: 1,
      stderr: "",
      stdout: `${JSON.stringify({ error: { code: "INVALID_ARGUMENT", message: `Unknown option: ${option}` } })}\n`,
    },
    text: { exitCode: 1, stdout: "", stderr: `Unknown option: ${option}\n` },
    requests: [],
  });
});

test.each([
  [["--json", "logs", "--tail", "--", "--taill=1", "--tail=1"], "Missing value for --tail"],
  [["logs", "--tail=0", "--tail=1", "--json"], "--tail must be 1–5000"],
  [["logs", "--tail=--taill=1", "--tail=1", "--json"], "--tail must be 1–5000"],
  [["logs", "--tail", "--timeout=1", "--tail=1", "--json"], "Missing value for --tail"],
  [["logs", "--tail=1", "--tail", "--json"], "Missing value for --tail"],
] as const)("logs rejects invalid tail occurrences in %j without sending a request", async (args, message) => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run(...args);
  expect({ stdout, stderr, exitCode, requests: requests.slice(before) }).toEqual({
    stdout: `${JSON.stringify({ error: { code: "INVALID_ARGUMENT", message } })}\n`,
    stderr: "",
    exitCode: 1,
    requests: [],
  });
});

test("logs accepts both value forms and preserves option-shaped literals after the separator", async () => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run(
    "--json",
    "logs",
    "--timeout",
    "1",
    "--level=info",
    "--tail",
    "1",
    "--",
    "--taill=1",
    "--help",
  );
  expect({ stderr, exitCode, requests: requests.slice(before) }).toEqual({
    stderr: "",
    exitCode: 0,
    requests: ["GET /api/logs?tail=1&level=info"],
  });
  expect(JSON.parse(stdout)).toEqual({ data: { entries: entries.slice(-1) } });
});

test.each([
  ["version", "--help", "version"],
  ["logs", "-h", "logs"],
] as const)("%s %s still displays help without sending a request", async (command, help, name) => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run(command, help, "--json");
  expect({ stderr, exitCode, requests: requests.slice(before) }).toEqual({ stderr: "", exitCode: 0, requests: [] });
  expect(JSON.parse(stdout)).toEqual({ data: { help: expect.stringContaining(name) } });
});

test("version still succeeds in JSON mode", async () => {
  const { stdout, stderr, exitCode } = await run("version", "--json");
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(JSON.parse(stdout)).toEqual({ data: { version: expect.any(String), summary: expect.any(String) } });
});

test.each([
  [["--format", "json"], "json", { id: "fixture", items: [] }],
  [["--format=prometheus"], "prometheus", { text: '{"id":"fixture","items":[]}' }],
] as const)("metrics %j requests the given format", async (args, format, data) => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run("metrics", ...args, "--json");
  expect({ stderr, exitCode, requests: requests.slice(before) }).toEqual({
    stderr: "",
    exitCode: 0,
    requests: [`GET /api/metrics?format=${format}`],
  });
  expect(JSON.parse(stdout)).toEqual({ data });
});

test.each([
  [["--tail=1"], "1", entries.slice(-1)],
  [["--tail", "1"], "1", entries.slice(-1)],
  [["--tail", "2", "--tail=1", "--", "--tail=2"], "1", entries.slice(-1)],
  [[], "200", entries],
] as const)("logs %j reads exactly the requested tail", async (args, tail, expected) => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run("--json", "logs", ...args);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(JSON.parse(stdout)).toEqual({ data: { entries: expected } });
  expect(requests.slice(before)).toEqual([`GET /api/logs?tail=${tail}`]);
});

test("nested logs retain NDJSON output and Citty's camel-case flags", async () => {
  const before = requests.length;
  const { stdout, stderr, exitCode } = await run("logs", "stream", "--follow", "--maxEvents=1", "--json");
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const frames = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(frames).toContainEqual({
    type: "event",
    event: "log",
    data: { text: "latest" },
  });
  expect(requests.slice(before)).toEqual(["GET /api/logs/stream"]);
});

test("named quest reads keep leaf options and literal quest prompts stay literal", async () => {
  const before = requests.length;
  expect((await run("quest", "activity", "fixture", "--limit", "1", "--json")).exitCode).toBe(0);
  expect((await run("quest", "-r", "repo-fixture", "activity", "fixture", "--limit=2", "--json")).exitCode).toBe(0);
  expect((await run("quest", "-r", "repo-fixture", "--json", "--", "--literal-prompt")).exitCode).toBe(0);
  expect(requests.slice(before)).toEqual([
    "GET /api/quests/fixture/activity?limit=1",
    "GET /api/quests/fixture/activity?limit=2",
    "POST /api/requests",
  ]);
});
