import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "arise-quest-show-"));
const cli = fileURLToPath(new URL("./main.ts", import.meta.url));
const quest = {
  id: "fixture-quest-one",
  title: "Show fixture",
  status: "waiting",
  lane: "waiting",
  costUsd: 0,
  facts: {},
  steps: [],
  events: [],
};
const ids = [quest.id, "fixture-quest-two"];
const uniquePrefix = "fixture-quest-o";
const ambiguousPrefix = "fixture-quest";
const detailPath = `/api/quests/${quest.id}`;
const identities = "/api/quest-identities/";
const requests: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    requests.push(path);
    if (path === detailPath) return Response.json(quest);
    if (path.startsWith(identities)) {
      const prefix = path.slice(identities.length);
      const matches = ids.includes(prefix) ? [prefix] : ids.filter((candidate) => candidate.startsWith(prefix));
      const id = matches[0];
      if (id === undefined) return Response.json({ error: "quest not found", code: "QUEST_NOT_FOUND" }, { status: 404 });
      if (matches.length > 1) {
        return Response.json({ error: "ambiguous quest prefix", code: "QUEST_AMBIGUOUS", matches, truncated: true }, { status: 409 });
      }
      return Response.json({ id });
    }
    return Response.json({ error: "unexpected route" }, { status: 404 });
  },
});

afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function show(id: string, ...flags: string[]) {
  const before = requests.length;
  const child = Bun.spawn([process.execPath, cli, "show", id, ...flags], {
    env: { HOME: home, ARISE_HOME: home, ARISE_API_URL: server.url.origin, ARISE_API_TOKEN: "fixture-local-token", PATH: "" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode, requests: requests.slice(before) };
}

test("show resolves a unique prefix in both modes and prints only quest details in JSON", async () => {
  const text = await show(uniquePrefix);
  const jsonPrefix = await show(uniquePrefix, "--json");
  const jsonFull = await show(quest.id, "--json");
  const prefixRequests = [`${identities}${uniquePrefix}`, detailPath];

  expect(text).toEqual({
    stdout: expect.stringContaining(quest.title),
    stderr: "",
    exitCode: 0,
    requests: prefixRequests,
  });
  expect(text.stdout).toContain("Steps:");
  for (const { result, expectedRequests } of [
    { result: jsonPrefix, expectedRequests: prefixRequests },
    { result: jsonFull, expectedRequests: [`${identities}${quest.id}`, detailPath] },
  ]) {
    const { stdout, ...execution } = result;
    expect(execution).toEqual({
      stderr: "",
      exitCode: 0,
      requests: expectedRequests,
    });
    expect(stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(stdout)).toEqual({ data: quest });
  }
});

test.each([
  ["missing", { code: "QUEST_NOT_FOUND", message: "quest not found", httpStatus: 404 }],
  [ambiguousPrefix, { code: "QUEST_AMBIGUOUS", message: "ambiguous quest prefix", httpStatus: 409, matches: ids, truncated: true }],
] as const)("show --json preserves the daemon diagnostic for %s without fetching quest details", async (prefix, error) => {
  const { stdout, ...result } = await show(prefix, "--json");
  expect(result).toEqual({ exitCode: 1, stderr: "", requests: [`${identities}${prefix}`] });
  expect(stdout.trimEnd().split("\n")).toHaveLength(1);
  expect(JSON.parse(stdout)).toEqual({ error: { ...error, problems: [] } });
});
