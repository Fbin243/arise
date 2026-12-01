import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch } from "@arise/client";
import { runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { integrationSurfaceCommands, packSurfaceCommands } from "./extension-command.js";
import { outputClient, registerLocalApproval } from "./output.js";
import { packCommand, parseJsonObject } from "./pack-command.js";

const root = await mkdtemp(join(tmpdir(), "arise-config-input-"));
const calls: { path: string; body: unknown; authorization: string | null }[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    calls.push({ path: new URL(request.url).pathname, body: await request.json(), authorization: request.headers.get("authorization") });
    return Response.json({ path: "/fixture/config.yaml", reloadProblems: [] });
  },
});
const connection = { baseUrl: server.url.origin, origin: server.url.origin };
const client = outputClient(
  new AriseApi({ baseUrl: connection.baseUrl, fetchImpl: createConnectionFetch(connection, () => Promise.resolve("fixture-token")) }),
);
const log = spyOn(console, "log").mockImplementation(() => undefined);
afterEach(() => {
  registerLocalApproval();
  calls.length = 0;
  log.mockClear();
  process.exitCode = 0;
});
afterAll(async () => {
  log.mockRestore();
  await server.stop(true);
  await rm(root, { recursive: true, force: true });
});

async function file(raw: string) {
  const path = join(root, `${crypto.randomUUID()}.json`);
  await writeFile(path, raw);
  return path;
}

test.each(['{"nested":[1e400]}', '{"nested":{"value":-1e400}}'])("inline pack config rejects overflow: %s", (raw) => {
  expect(() => parseJsonObject(raw)).toThrow();
});

test("inline syntax errors do not reflect private JSON contents", () => {
  let failure: unknown;
  try {
    parseJsonObject('{"private-fixture-value":');
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ code: "INVALID_INPUT" });
  expect(String(failure)).not.toContain("private-fixture-value");
});

test.each(["pack", "integration"])("%s bounded body parser rejects nested overflow before approval or HTTP", async (kind) => {
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  const path = await file(kind === "pack" ? '{"config":{"nested":[1e400]}}' : '{"value":{"nested":[1e400]}}');
  const command = { subCommands: kind === "pack" ? packSurfaceCommands(client) : integrationSurfaceCommands(client) };
  const args = kind === "pack" ? ["settings-set", "owner/name"] : ["config-set", "code"];
  await expect(runCommand(command, { rawArgs: [...args, "--scope", "user", "--input", path] })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  expect(approvals).toBe(0);
  expect(calls).toEqual([]);
});

test("inline and file pack configs retain equal finite nested values through authenticated real HTTP and trusted approval", async () => {
  const config = { nested: [{ values: [false, 0, "", null, { unicode: "雪" }] }], empty: {}, max: 1e308 };
  const raw = JSON.stringify(config);
  const path = await file(raw);
  const decisions: unknown[] = [];
  registerLocalApproval(async (request) => {
    decisions.push(request);
    expect(request.operation).toBe("packSettings");
    expect(request.target).toEqual(["owner/name", { enabled: false, config }, {}]);
    expect(calls).toHaveLength(decisions.length - 1);
    return true;
  }, connection.origin);
  for (const input of [
    ["--config-json", raw],
    ["--config-file", path],
  ]) {
    await runCommand(packCommand(client), { rawArgs: ["config", "owner/name", "--disable", ...input] });
    expect(calls.at(-1)).toEqual({
      path: "/api/packs/owner/name/settings",
      body: { enabled: false, config },
      authorization: "Bearer fixture-token",
    });
  }
  expect(decisions).toHaveLength(2);
});
