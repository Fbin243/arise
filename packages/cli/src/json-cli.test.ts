import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const home = mkdtempSync(join(tmpdir(), "arise-json-cli-"));
const missingRepo = join(realpathSync(home), "missing-checkout");
const cli = fileURLToPath(new URL("./main.ts", import.meta.url));
const calls: { method: string; path: string; body: unknown }[] = [];
const factsQuestId = "facts-fixture-quest";
const factsQuestPath = `/api/quests/${factsQuestId}`;
const worktreeQuestId = "worktree-fixture-quest";
const worktreePath = `/api/quests/${worktreeQuestId}/worktree`;
const missingQuestId = "12d3660e-8dbb-4a8e-996b-44e7ddd5ba82";
const missingActivityPath = `/api/quests/${missingQuestId}/activity`;
const seedFacts = { version: 1, obsolete: true };
let facts: Record<string, unknown> = { ...seedFacts };
let stopped = false;

function editFixtureFacts(body: string) {
  const edit: { facts: Record<string, unknown> } = JSON.parse(body);
  const changed: string[] = [];
  for (const [key, value] of Object.entries(edit.facts)) {
    if (value === null) {
      if (key in facts) changed.push(`-${key}`);
      delete facts[key];
    } else if (JSON.stringify(facts[key]) !== JSON.stringify(value)) {
      changed.push(key in facts ? key : `+${key}`);
      facts[key] = value;
    }
  }
  return { changed };
}

function factsFixtureResponse(method: string, path: string, body: string | undefined) {
  if (path === `/api/quest-identities/${factsQuestId}`) return Response.json({ id: factsQuestId });
  if (path === factsQuestPath && method === "GET") return Response.json({ id: factsQuestId, facts });
  if (path === `${factsQuestPath}/facts` && method === "PUT" && body !== undefined) {
    return Response.json(editFixtureFacts(body));
  }
  return null;
}

function repoFixtureResponse(method: string, path: string, body: string | undefined) {
  if (path !== "/api/repos" || method !== "POST") return null;
  if (body === JSON.stringify({ path: missingRepo })) {
    return Response.json({ error: `Repository path does not exist: ${missingRepo}` }, { status: 400 });
  }
  return Response.json({ name: "fixture-repo" });
}

function worktreeFixtureResponse(method: string, path: string) {
  if (method === "GET" && path === `/api/quest-identities/${worktreeQuestId}`) return Response.json({ id: worktreeQuestId });
  if (method === "POST" && path === worktreePath)
    return Response.json({ needsConfirm: true, reasons: ["quest is running a step"] }, { status: 409 });
  return null;
}

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === "GET" ? undefined : await request.text();
    calls.push({ method: request.method, path, body });
    const fixtureResponse =
      factsFixtureResponse(request.method, path, body) ??
      repoFixtureResponse(request.method, path, body) ??
      worktreeFixtureResponse(request.method, path);
    if (fixtureResponse !== null) return fixtureResponse;
    if (path === "/api/events" || path === "/api/logs/stream") {
      return new Response('event: log\ndata: {"text":"fixture","url":"http://localhost/auth?token=private-stream-value"}\n\n', {
        headers: { "content-type": "text/event-stream" },
      });
    }
    if (path === "/api/quests")
      return Response.json([
        { id: "full-untruncated-quest-id", status: "waiting", lane: "waiting", costUsd: 0, title: "fixture", facts: {} },
      ]);
    if (path === "/api/quests/missing") return Response.json({ error: "not found", problems: ["missing quest"] }, { status: 404 });
    if (path === missingActivityPath) {
      return Response.json({ error: "quest not found", code: "QUEST_NOT_FOUND" }, { status: 404 });
    }
    if (path === "/api/stop" && request.method === "POST") stopped = true;
    if (path === "/api/status") return Response.json({ stopped });
    if (path === "/api/registry/entries/cron") return Response.json({ items: [{ id: "nightly" }] });
    if (path === "/api/packs/a/b/settings") return Response.json({ path: "/fixture/config.yaml", reloadProblems: ["warning"] });
    if (path === "/api/providers") return Response.json([]);
    return Response.json({ ok: true, id: "full-untruncated-quest-id", items: [] });
  },
});

const env = {
  HOME: home,
  ARISE_HOME: home,
  ARISE_API_URL: server.url.origin,
  ARISE_API_TOKEN: "fixture-local-token",
  ARISE_TUNNEL: "none",
  PATH: "",
};

beforeEach(() => {
  facts = { ...seedFacts };
  stopped = false;
});

afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function run(args: string[], stdin?: string, cwd = process.cwd()) {
  const child = Bun.spawn([Bun.which("bun") ?? Bun.argv[0] ?? "bun", cli, ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("worktree use prints the running step warning and requires --yes", async () => {
  const before = calls.length;
  const result = await run(["worktree", "use", worktreeQuestId, "arise/target"]);
  expect(result).toEqual({
    exitCode: 1,
    stdout: "- quest is running a step\nre-run with --yes to switch anyway\n",
    stderr: "",
  });
  expect(calls.slice(before)).toContainEqual({
    method: "POST",
    path: worktreePath,
    body: JSON.stringify({ target: "arise/target", confirm: false }),
  });
});

test("repo add registers a resolved path without prompting or printing terminal errors", async () => {
  const before = calls.length;
  const cwd = realpathSync(home);
  const { promise: drained, resolve: finish } = Promise.withResolvers<void>();
  let output = "";
  const child = Bun.spawn([process.execPath, cli, "repo", "add", "./fixture-repo"], {
    cwd,
    env,
    timeout: 30_000,
    killSignal: "SIGKILL",
    terminal: {
      data(_terminal, bytes) {
        output += Buffer.from(bytes).toString();
      },
      exit() {
        finish();
      },
    },
  });
  try {
    const [exitCode] = await Promise.all([child.exited, drained]);
    expect({ exitCode, output: output.replaceAll("\r\n", "\n") }).toEqual({
      exitCode: 0,
      output: "registered fixture-repo\n",
    });
    expect(calls.slice(before)).toEqual([
      { method: "POST", path: "/api/repos", body: JSON.stringify({ path: join(cwd, "fixture-repo") }) },
    ]);
  } finally {
    child.terminal?.close();
  }
}, 35_000);

test("repo add reports the missing repository path from the daemon and exits without registering", async () => {
  const result = await run(["repo", "add", missingRepo]);
  expect(result).toEqual({
    exitCode: 1,
    stdout: "",
    stderr: expect.stringContaining(`Repository path does not exist: ${missingRepo}`),
  });
  expect(result.stderr).not.toContain("registered");
});

test("spawned existing and named read commands produce one native JSON result", async () => {
  const status = await run(["status", "--json"]);
  expect(status.exitCode).toBe(0);
  expect(status.stdout.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(status.stdout).data[0].id).toBe("full-untruncated-quest-id");
  const state = await run(["system", "status", "--json"]);
  expect(JSON.parse(state.stdout)).toEqual({ data: { stopped: false } });
  const registry = await run(["registry", "list", "cron", "--json"]);
  expect(JSON.parse(registry.stdout).data.items[0].id).toBe("nightly");
});

test.each([
  [[], "USAGE arise ", []],
  [["version"], "USAGE arise version ", []],
  [["registry", "get"], "USAGE registry get [OPTIONS] <KIND> <ID>", []],
  [["quest"], "USAGE arise quest [OPTIONS] <PROMPT>", []],
  [["quest", "page"], "USAGE arise quest page [OPTIONS]", ["--limit=", "--after=", "--q=", "--repo="]],
  [["quest", "resolve"], "USAGE arise quest resolve [OPTIONS] <PREFIX>", ["Exact ID or case-sensitive prefix (Required)"]],
  [["quest", "activity"], "USAGE arise quest activity [OPTIONS] <ID>", ["--limit="]],
  [
    ["quest", "transcript-page"],
    "USAGE arise quest transcript-page [OPTIONS] <ID> --session=<session>",
    ["--limit=", "--max-bytes=", "--deadline=", "--cursor="],
  ],
  [["quest", "timeline"], "USAGE arise quest timeline [OPTIONS] <ID>", []],
  [["quest", "forms", "list"], "USAGE forms list [OPTIONS] <ID> --session=<session>", []],
  [["quest", "forms", "reply"], "USAGE forms reply [OPTIONS] <ID> --session=<session> --form=<form> --input=<input>", []],
] as const)("help for command %j prints the same usage in both formats", async (command, usage, details) => {
  const before = calls.length;
  for (const flag of ["--help", "-h"]) {
    const ordinary = await run([...command, flag]);
    expect({ stderr: ordinary.stderr, exitCode: ordinary.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const help = stripVTControlCharacters(ordinary.stdout);
    for (const text of [usage, ...details]) expect(help).toContain(text);
    for (const args of [
      ["--json", ...command, flag],
      [...command, flag, "--json"],
    ]) {
      const { stdout, stderr, exitCode } = await run(args);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(stdout.trimEnd().split("\n")).toHaveLength(1);
      expect(JSON.parse(stdout)).toEqual({ data: { help: ordinary.stdout.slice(0, -1) } });
    }
  }
  expect(calls.slice(before)).toEqual([]);
});

test.each([
  [["--scope=invalid"], /user.*project/],
  [["--scope=project"], /requires --repo/],
  [["--scope=user", "--repo=fixture-repo"], /cannot include --repo/],
  [["--system"], /--system is not supported/],
] as const)("registry get rejects %j before requesting the daemon", async (flags, message) => {
  const before = calls.length;
  const result = await run(["registry", "get", "pipelines", "nightly", ...flags, "--json"]);
  expect({ ...result, stdout: JSON.parse(result.stdout), requests: calls.slice(before) }).toEqual({
    exitCode: 1,
    stdout: { error: { code: "INVALID_ARGUMENT", message: expect.stringMatching(message) } },
    stderr: "",
    requests: [],
  });
});

test("bare stop prints both usages without sending a request or turning on STOP", async () => {
  const before = calls.length;
  const result = await run(["stop"]);
  expect({ ...result, requests: calls.slice(before), stopped }).toEqual({
    exitCode: 1,
    stdout: "",
    stderr: expect.stringContaining("arise stop <id>"),
    requests: [],
    stopped: false,
  });
  expect(result.stderr).toContain("arise stop --all");
});

test("bare stop reports INVALID_ARGUMENT in JSON without turning on STOP", async () => {
  const before = calls.length;
  const result = await run(["stop", "--json"]);
  expect({ ...result, stdout: JSON.parse(result.stdout), requests: calls.slice(before), stopped }).toEqual({
    exitCode: 1,
    stdout: { error: { code: "INVALID_ARGUMENT", message: expect.stringMatching(/arise stop <id>.*arise stop --all/) } },
    stderr: "",
    requests: [],
    stopped: false,
  });
});

test("stop resolves a quest ID and forwards the reason without turning on STOP", async () => {
  const before = calls.length;
  const result = await run(["stop", "full-untruncated", "--reason", "fixture reason"]);
  expect(result.exitCode).toBe(0);
  expect(calls.slice(before)).toEqual([
    { method: "GET", path: "/api/quest-identities/full-untruncated", body: undefined },
    { method: "POST", path: "/api/quests/full-untruncated-quest-id/stop", body: JSON.stringify({ reason: "fixture reason" }) },
  ]);
  expect(stopped).toBe(false);
});

test.each([
  {
    form: "space-separated",
    flags: ["--set", "alpha=2", "--set", "beta=true"],
    edits: { alpha: 2, beta: true },
    changes: "+alpha, +beta",
    saved: { ...seedFacts, alpha: 2, beta: true },
  },
  {
    form: "equals",
    flags: ["--set=version=2", "--set=label=ready"],
    edits: { version: 2, label: "ready" },
    changes: "version, +label",
    saved: { ...seedFacts, version: 2, label: "ready" },
  },
  {
    form: "mixed",
    flags: ["--set", "obsolete=null", "--set=enabled=true"],
    edits: { obsolete: null, enabled: true },
    changes: "-obsolete, +enabled",
    saved: { version: 1, enabled: true },
  },
  {
    form: "mixed with a repeated key",
    flags: ["--set=version=2", "--set", "version=3", "--set=enabled=true"],
    edits: { version: 3, enabled: true },
    changes: "version, +enabled",
    saved: { ...seedFacts, version: 3, enabled: true },
  },
])("facts applies repeatable --set ($form) in one edit request", async ({ flags, edits, changes, saved }) => {
  const before = calls.length;
  const result = await run(["facts", factsQuestId, ...flags]);
  expect({
    ...result,
    requests: calls.slice(before).filter((call) => call.method !== "GET"),
  }).toEqual({
    exitCode: 0,
    stdout: `${changes}\n`,
    stderr: "",
    requests: [{ method: "PUT", path: `${factsQuestPath}/facts`, body: JSON.stringify({ facts: edits, replace: false }) }],
  });
  const read = await run(["facts", factsQuestId]);
  expect({ ...read, stdout: JSON.parse(read.stdout) }).toEqual({ exitCode: 0, stdout: saved, stderr: "" });
});

test.each([
  {
    file: "--set=fixture.json",
    flags: ["--file", "--set=fixture.json"],
    edits: { version: 2, fromFile: true },
    changes: "version, +fromFile",
  },
  {
    file: "--set=version=9",
    flags: ["--set=version=3", "--file", "--set=version=9", "--set", "enabled=true"],
    edits: { version: 3, fromFile: true, enabled: true },
    changes: "version, +fromFile, +enabled",
  },
])("facts treats $file as the --file value", async ({ file, flags, edits, changes }) => {
  writeFileSync(join(home, file), '{"version":2,"fromFile":true}');
  const before = calls.length;
  const result = await run(["facts", factsQuestId, ...flags], undefined, home);
  expect({
    ...result,
    requests: calls.slice(before).filter((call) => call.method !== "GET"),
  }).toEqual({
    exitCode: 0,
    stdout: `${changes}\n`,
    stderr: "",
    requests: [{ method: "PUT", path: `${factsQuestPath}/facts`, body: JSON.stringify({ facts: edits, replace: false }) }],
  });
  const read = await run(["facts", factsQuestId]);
  expect({ ...read, stdout: JSON.parse(read.stdout) }).toEqual({ exitCode: 0, stdout: { ...seedFacts, ...edits }, stderr: "" });
});

test.each([
  ["without a quest ID", []],
  ["with a quest ID", ["full-untruncated"]],
] as const)("stop --all %s sends only the global STOP request", async (_scenario, ids) => {
  const before = calls.length;
  const result = await run(["stop", ...ids, "--all"]);
  expect(result.exitCode).toBe(0);
  expect(calls.slice(before)).toEqual([{ method: "POST", path: "/api/stop", body: "" }]);
  expect(stopped).toBe(true);
});

test("connection initialization errors produce one redacted JSON error before transport", async () => {
  const child = Bun.spawn([process.execPath, cli, "system", "status", "--json"], {
    env: { HOME: home, ARISE_HOME: home, ARISE_API_URL: "http://fixture-password@localhost", PATH: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(exitCode).toBe(1);
  expect(stdout.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(stdout)).toMatchObject({ error: { code: "CLI_ERROR" } });
  expect(stdout + stderr).not.toContain("fixture-password");
});

test.each([
  ["activity", ["--pipeline", "lab-ok"], "lab-ok"],
  ["steps", ["--pipeline", "lab-ok"], "lab-ok"],
  ["timeline", ["--pipeline", "lab-ok"], "lab-ok"],
  ["steps", [], undefined],
  ["timeline", ["-p", "lab-ok"], "lab-ok"],
  ["--help", [], undefined],
  ["-h", [], undefined],
] as const)("quest submits literal %s with flags %j", async (prompt, flags, pipeline) => {
  const before = calls.length;
  const result = await run(["--json", "quest", ...flags, "--", prompt]);
  expect(result.exitCode).toBe(0);
  const requests = calls.slice(before);
  expect(requests).toEqual([{ method: "POST", path: "/api/requests", body: expect.any(String) }]);
  const body = JSON.parse(String(requests[0]?.body));
  expect(body.text).toBe(prompt);
  expect(body.pipeline).toBe(pipeline);
});

test.each([
  ["activity", []],
  ["steps", []],
  ["timeline", []],
  ["steps", ["--"]],
] as const)("quest reads %s with separator %j", async (command, separator) => {
  const id = "full-untruncated-quest-id";
  const before = calls.length;
  const result = await run(["--json", "quest", command, ...separator, id]);
  expect(result.exitCode).toBe(0);
  expect(calls.slice(before)).toEqual([{ method: "GET", path: `/api/quests/${id}/${command}`, body: undefined }]);
});

test("new subcommands preserve their own read output without running the parent", async () => {
  const before = calls.length;
  const prices = await run(["model", "prices", "--json"]);
  expect(prices.exitCode).toBe(0);
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/model-prices"]);
  const next = calls.length;
  const doctor = await run(["doctor", "get", "--cached", "--json"]);
  expect(doctor.exitCode).toBe(0);
  expect(JSON.parse(doctor.stdout)).toMatchObject({ data: { ok: true } });
  expect(calls.slice(next).map((call) => call.path)).toEqual(["/api/health/doctor"]);
});

test("manual agent connection exports the selected home and daemon origin without credentials", async () => {
  const result = await run(["agent", "connect", "--agent", "fixture-client", "--scope", "user", "--json"]);
  expect(result.exitCode).toBe(0);
  const data: unknown = JSON.parse(result.stdout);
  expect(JSON.stringify(data)).toContain(server.url.origin);
  expect(JSON.stringify(data)).toContain(home);
  expect(result.stdout + result.stderr).not.toContain("fixture-local-token");
});

test("spawned observations emit only bounded redacted NDJSON and no trailing result envelope", async () => {
  for (const args of [
    ["events", "--follow", "--timeout", "1", "--max-events", "1", "--json"],
    ["logs", "stream", "--follow", "--timeout", "1", "--max-events", "1", "--level", "fatal", "--json"],
    ["logs", "--follow", "--timeout", "1", "--max-events", "1", "--level", "fatal", "--json"],
  ]) {
    const result = await run(args);
    expect(result.exitCode).toBe(0);
    const frames: unknown[] = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: "event", event: "log" });
    expect(frames[1]).toMatchObject({ type: "summary", count: 1, truncated: true, timedOut: false });
    expect(result.stdout + result.stderr).not.toContain("private-stream-value");
    expect(result.stdout).not.toContain('"data":null');
    expect(result.stderr).toBe("");
  }
});

test("stream validation failures use stderr even before the first frame", async () => {
  const before = calls.length;
  const result = await run(["events", "--follow", "--timeout", "0", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toBe("");
  expect(JSON.parse(result.stderr)).toHaveProperty("error");
  expect(calls).toHaveLength(before);
});

test("API errors remain nonzero and full exact IDs never require list prefix resolution", async () => {
  const before = calls.length;
  const result = await run(["show", "missing", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).error.httpStatus).toBe(404);
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/quests/missing"]);
});

test("quest activity reports a missing exact ID as a single JSON error", async () => {
  const before = calls.length;
  const { stdout, stderr, exitCode } = await run(["quest", "activity", missingQuestId, "--json"]);
  expect(exitCode).toBe(1);
  expect(stderr).toBe("");
  expect(stdout.trimEnd().split("\n")).toHaveLength(1);
  expect(JSON.parse(stdout)).toEqual({
    error: expect.objectContaining({ code: "QUEST_NOT_FOUND", message: "quest not found", httpStatus: 404 }),
  });
  expect(calls.slice(before)).toEqual([{ method: "GET", path: missingActivityPath, body: undefined }]);
});

test("pack config new and legacy inputs retain parsing and run directly", async () => {
  const before = calls.length;
  const result = await run(["pack", "config", "a/b", "--json", '{"setting":1}', "--json"]);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toContain("deprecated");
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/packs/a/b/settings"]);
  const modern = await run(["pack", "config", "a/b", "--config-file", "-", "--json"], '{"enabled":"yes"}');
  expect(modern.exitCode).toBe(0);
  expect(calls.slice(before)).toHaveLength(2);
});

test("JSON runs resume directly and rejects literal credentials", async () => {
  const before = calls.length;
  const result = await run(["resume", "--json"]);
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ data: { ok: true } });
  const key = await run(["login", "provider", "--key", "private-fixture-secret", "--json"]);
  expect(key.exitCode).toBe(1);
  expect(key.stdout + key.stderr).not.toContain("private-fixture-secret");
  expect(JSON.parse(key.stdout).error.code).toBe("PRIVATE_INPUT_REQUIRED");
  const daemon = await run(["daemon", "--json"]);
  expect(daemon.exitCode).toBe(1);
  expect(JSON.parse(daemon.stdout).error.code).toBe("UNSUPPORTED_OUTPUT");
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/resume"]);
});

test("full request submission validates stdin and submits directly", async () => {
  const before = calls.length;
  const result = await run(["quest", "submit", "--input", "-", "--json"], '{"text":"hello","facts":{"x":1},"key":"stable"}');
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ data: { id: "full-untruncated-quest-id" } });
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/requests"]);
  const invalid = await run(["quest", "submit", "--input", "-", "--json"], '{"text":"hello","unknown":true}');
  expect(JSON.parse(invalid.stdout).error.code).toBe("INVALID_INPUT");
});
