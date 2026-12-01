import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { Hono } from "hono";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { definitionRoutes } from "./routes-definitions.js";

const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "arise-authoring-")));
  const home = join(dir, "home");
  const repo = join(dir, "project");
  mkdirSync(home);
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    home,
    stopFile: join(dir, "STOP"),
    ports: fake.ports,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  const registered = engine.config.registerRepo(repo);
  let changes = 0;
  const app = new Hono().route("/api", definitionRoutes({ engine, onChange: () => (changes += 1) }));
  app.onError((error, c) => {
    if (error instanceof HttpError) return c.json({ error: error.message, problems: error.problems }, error.status as 400);
    throw error;
  });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  cleanup.push(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { home, repo, registered, dir, engine, call, changes: () => changes };
}

const event = { schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }, key: "id" };
const action = { run: "echo.sh", with: { type: "object" }, outputs: { type: "object" } };

test("authors all definition kinds and preserves protocol 2-only validation without executing saves", async () => {
  const c = setup();
  const cases = [
    { kind: "events", id: "demo.updated", value: event },
    { kind: "actions", id: "demo.echo", value: action },
    { kind: "watchers", id: "poll", value: { run: "echo.sh", enabled: false, emits: ["demo.updated"] } },
  ];
  for (const item of cases) {
    const path = `/definitions/${item.kind}/${item.id}?scope=user`;
    const save = await c.call("PUT", path, { value: item.value });
    expect(save.status).toBe(200);
    expect(await save.json()).toMatchObject({ ok: true, id: item.id, scope: "user", reloadProblems: [] });
    expect(await (await c.call("GET", path)).json()).toMatchObject({ id: item.id, kind: item.kind, value: item.value });
    expect((await c.call("GET", `/definitions/${item.kind}?scope=user`)).status).toBe(200);
  }
  const reject = await c.call("PUT", "/definitions/actions/demo.echo?scope=user", { value: { ...action, protocol: 1 } });
  expect(reject.status).toBe(422);
  expect(c.changes()).toBe(3);
  expect((await c.call("DELETE", "/definitions/events/demo.updated?scope=user")).status).toBe(200);
  expect((await c.call("GET", "/definitions/events/demo.updated?scope=user")).status).toBe(404);
});

test("requires explicit coherent scope and resolves registered project identity", async () => {
  const c = setup();
  expect((await c.call("GET", "/definitions/events")).status).toBe(400);
  expect((await c.call("GET", "/script-files?scope=project")).status).toBe(400);
  expect((await c.call("GET", "/script-files?scope=project&repo=missing")).status).toBe(404);
  expect((await c.call("GET", `/script-files?scope=user&repo=${c.registered.id}`)).status).toBe(400);
  const query = `scope=project&repo=${encodeURIComponent(c.registered.id)}`;
  expect((await c.call("PUT", `/definitions/events/local?${query}`, { raw: "schema: {type: object}\n" })).status).toBe(200);
  expect(existsSync(join(c.repo, ".arise", "events", "local.yaml"))).toBe(true);
  expect((await c.call("GET", "/definitions/events/local?scope=user")).status).toBe(404);
  expect((await c.call("DELETE", `/definitions/events/local?${query}`)).status).toBe(200);
});

test("rejects non-exact IDs, traversal, encoded slash, protected files and unknown scope keys", async () => {
  const c = setup();
  for (const id of ["a%2Fb", "%252F", "a..b", "a%5Cb", ".env", "api-token", "packs", "state.db"]) {
    const result = await c.call("PUT", `/script-files/${id}?scope=user`, { content: "text", executable: false });
    expect([400, 403]).toContain(result.status);
  }
  expect((await c.call("GET", "/script-files?scope=user&path=/etc/passwd")).status).toBe(400);
  expect((await c.call("PUT", "/definitions/events/a?scope=user", { raw: "{}", value: event })).status).toBe(400);
  expect((await c.call("PUT", "/definitions/events/a?scope=user", { value: { ...event, id: "another" } })).status).toBe(422);
  expect((await c.call("PUT", "/definitions/events/a?scope=user", { raw: "schema: [\n" })).status).toBe(422);
});

test("saves scripts atomically with explicit executable mode and never runs their content", async () => {
  const c = setup();
  const sentinel = join(c.dir, "executed");
  const content = `touch '${sentinel}'\n`;
  const path = "/script-files/echo.sh?scope=user";
  expect((await c.call("PUT", path, { content })).status).toBe(400);
  expect((await c.call("PUT", path, { content, executable: true })).status).toBe(200);
  expect(statSync(join(c.home, "scripts", "echo.sh")).mode & 0o777).toBe(0o700);
  expect(await (await c.call("GET", path)).json()).toMatchObject({
    id: "echo.sh",
    content,
    executable: true,
    bytes: Buffer.byteLength(content),
  });
  expect((await c.call("PUT", path, { content: "replacement", executable: false })).status).toBe(200);
  expect(statSync(join(c.home, "scripts", "echo.sh")).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(c.home, "scripts"))).toEqual(["echo.sh"]);
  expect(existsSync(sentinel)).toBe(false);
  expect((await c.call("DELETE", path)).status).toBe(200);
  expect((await c.call("DELETE", path)).status).toBe(404);
});

test("rejects file and parent symlinks for reads, writes, lists and deletion", async () => {
  const c = setup();
  const outside = join(c.dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "safe.sh"), "original");
  symlinkSync(outside, join(c.home, "scripts"));
  for (const method of ["GET", "PUT", "DELETE"]) {
    expect((await c.call(method, "/script-files/safe.sh?scope=user", { content: "changed", executable: false })).status).toBe(403);
  }
  expect((await c.call("GET", "/script-files?scope=user")).status).toBe(403);
  expect(readFileSync(join(outside, "safe.sh"), "utf8")).toBe("original");
  mkdirSync(join(c.home, "events"));
  symlinkSync(join(outside, "safe.sh"), join(c.home, "events", "linked.yaml"));
  expect((await c.call("GET", "/definitions/events/linked?scope=user")).status).toBe(403);
});

test("bounds UTF-8 bytes and request bodies and preserves previous files on rejection", async () => {
  const c = setup();
  const path = "/script-files/size.sh?scope=user";
  expect((await c.call("PUT", path, { content: "old", executable: false })).status).toBe(200);
  expect((await c.call("PUT", path, { content: "é".repeat(131_073), executable: false })).status).toBe(413);
  expect((await c.call("PUT", path, { content: "\ud800", executable: false })).status).toBe(422);
  expect((await c.call("PUT", path, { content: "a".repeat(1_048_577), executable: false })).status).toBe(413);
  expect(readFileSync(join(c.home, "scripts", "size.sh"), "utf8")).toBe("old");
  expect((await c.call("PUT", "/definitions/events/large?scope=user", { raw: `description: ${"é".repeat(32_769)}` })).status).toBe(413);
});

test("supports existing yml files and rejects ambiguous duplicate extensions", async () => {
  const c = setup();
  mkdirSync(join(c.home, "events"));
  writeFileSync(join(c.home, "events", "sample.yml"), "schema: {type: object}\n");
  expect((await c.call("GET", "/definitions/events/sample?scope=user")).status).toBe(200);
  expect((await c.call("PUT", "/definitions/events/sample?scope=user", { value: event })).status).toBe(200);
  expect(existsSync(join(c.home, "events", "sample.yaml"))).toBe(false);
  writeFileSync(join(c.home, "events", "sample.yaml"), "schema: {type: object}\n");
  expect((await c.call("GET", "/definitions/events/sample?scope=user")).status).toBe(409);
});

test("rolls back newly introduced semantic action problems without executing scripts", async () => {
  const c = setup();
  const path = "/definitions/actions/demo.echo?scope=user";
  expect((await c.call("PUT", path, { value: action })).status).toBe(200);
  const previous = readFileSync(join(c.home, "actions", "demo.echo.yaml"), "utf8");
  expect((await c.call("PUT", path, { value: { ...action, requires: ["not-a-capability"] } })).status).toBe(422);
  expect(readFileSync(join(c.home, "actions", "demo.echo.yaml"), "utf8")).toBe(previous);
  expect(c.changes()).toBe(1);
  expect(
    (await c.call("PUT", "/definitions/actions/demo.other?scope=user", { value: { ...action, requires: ["not-a-capability"] } })).status,
  ).toBe(422);
  expect(existsSync(join(c.home, "actions", "demo.other.yaml"))).toBe(false);
});

test("bounds directory enumeration with explicit truncation and validated limits", async () => {
  const c = setup();
  mkdirSync(join(c.home, "scripts"));
  for (let i = 0; i < 1100; i += 1) writeFileSync(join(c.home, "scripts", `file-${String(i)}.sh`), "");
  expect(await (await c.call("GET", "/script-files?scope=user&limit=2")).json()).toMatchObject({
    items: expect.any(Array),
    truncated: true,
  });
  const listed: unknown = await (await c.call("GET", "/script-files?scope=user&limit=2")).json();
  expect(listed).toHaveProperty("items", expect.arrayContaining([expect.objectContaining({ bytes: 0, executable: false })]));
  expect((await c.call("GET", "/script-files?scope=user&limit=201")).status).toBe(400);
});
