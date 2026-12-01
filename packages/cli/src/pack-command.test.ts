import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { packCommand, parseJsonObject, scopeOf } from "./pack-command.js";
import { formatInspection, formatOutdated, formatPack, formatPublish, formatTest, formatValidation, formatVerify } from "./pack-format.js";
import { scaffoldPack } from "./pack-scaffold.js";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

const REPORT = {
  id: "acme/x",
  version: "1.0.0",
  description: "d",
  arise: ">=2",
  compatible: true,
  scripts: [{ path: "scripts/a.py", executable: true, size: 3, interpreter: "python3", referencedBy: ["actions/a.yaml"] }],
  commands: [{ file: "mcps/r.yaml", command: "my-agent" }],
  permissions: { network: ["a.example"], workspace: "write", repo: false, secrets: ["TOK"] },
  secrets: ["TOK"],
  env: ["URL"],
  bins: [
    { name: "python3", found: true },
    { name: "ghost", found: false },
  ],
  requires: { "acme/lib": "^1" },
  integrations: ["github"],
  conflicts: { "acme/old": "*" },
  provides: { pipelines: ["p"], agents: [] },
  problems: [],
  warnings: ["binary ghost was not found on PATH"],
  unsandboxed: "no sandbox",
};

function view(over: Record<string, unknown> = {}) {
  return {
    token: "sha256:abc",
    intent: "add",
    scope: "user",
    problems: [],
    packs: [
      {
        id: "acme/x",
        version: "1.1.0",
        source: "github:acme/x@v1.1.0",
        commit: "c".repeat(40),
        hash: "sha256:h",
        status: "update",
        previous: "1.0.0",
        explicit: true,
        dependencies: {},
        report: REPORT,
        changes: [{ path: "scripts/a.py", status: "modified", kind: "script", diff: "-a\n+b" }],
      },
    ],
    ...over,
  };
}

function client(routes: Record<string, unknown>, calls: Call[]): AriseApi {
  return new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (async (input: Request | string | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path: `${url.pathname}${url.search}`,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const hit = routes[`${method} ${url.pathname}`];
      return new Response(JSON.stringify(hit ?? { error: "no route" }), { status: hit === undefined ? 404 : 200 });
    }) as never,
  });
}

let logs: string[] = [];
const log = spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
  logs.push(parts.join(" "));
});
afterEach(() => {
  logs = [];
  process.exitCode = 0;
});

async function run(api: AriseApi, args: string[], ask: (q: string) => boolean = () => true): Promise<void> {
  await runCommand(packCommand(api, ask), { rawArgs: args });
}

describe("pack formatting", () => {
  it("shows what a person must review before confirming", () => {
    const text = formatInspection(view() as never).join("\n");
    for (const part of [
      "acme/x@1.1.0 (update from 1.0.0)",
      "scripts/a.py  python3, executable, used by actions/a.yaml",
      "command my-agent",
      "ghost (not found)",
      "secrets:     TOK",
      "conflicts:   acme/old *",
      "integrations: github",
      "modified scripts/a.py (script)",
      "+b",
      "no sandbox",
    ]) {
      expect(text).toContain(part);
    }
    expect(formatInspection(view({ problems: ["acme/x: bad"] }) as never).join("\n")).toContain("blocked: acme/x: bad");
  });

  it("formats lists and reports", () => {
    expect(formatPack({ id: "a/b", version: "1.0.0", tier: "builtin", status: "invalid", description: "x", warnings: [] } as never)).toBe(
      "a/b@1.0.0  builtin  [invalid]  x",
    );
    expect(
      formatPack({ id: "a/b", version: "1.0.0", tier: "user", status: "active", description: "x", warnings: ["needs github"] } as never),
    ).toBe("a/b@1.0.0  user  x  [needs github]");
    expect(formatOutdated({ items: [] })).toEqual(["no packs installed"]);
    expect(formatOutdated({ items: [{ id: "a/b", current: "1.0.0", latest: "1.1.0", newer: true, note: "n" }] } as never)).toEqual([
      "a/b  1.0.0  -> 1.1.0  (n)",
    ]);
    expect(formatVerify({ results: [{ id: "a/b", version: "1", ok: false, problems: ["p"], integrations: [] }] })).toEqual([
      "FAILED   a/b@1: p",
    ]);
    expect(formatVerify({ results: [] })).toEqual(["no packs installed"]);
    expect(formatValidation({ ok: false, files: 2, problems: ["p"], warnings: ["w"], report: undefined } as never)).toEqual([
      "warning: w",
      "error: p",
      "1 problem(s)",
    ]);
    expect(
      formatTest({ ok: false, problems: ["tests/ missing"], results: [{ name: "a", ok: false, failures: ["boom"], durationMs: 5 }] }),
    ).toEqual(["error: tests/ missing", "FAIL  a  (5 ms)", "      boom"]);
    expect(
      formatPublish({
        ok: true,
        id: "a/b",
        version: "1.0.0",
        tag: "v1.0.0",
        created: true,
        commit: "abc",
        problems: [],
        next: ["git push origin v1.0.0"],
      }),
    ).toEqual(["a/b@1.0.0: tag v1.0.0 created abc", "next: git push origin v1.0.0"]);
    expect(
      formatPublish({ ok: false, id: null, version: null, tag: null, created: false, commit: null, problems: ["dirty"], next: [] }),
    ).toEqual(["error: dirty"]);
  });
});

describe("pack commands", () => {
  it("resolves local install paths in the CLI working directory before calling the daemon", async () => {
    for (const source of ["./my-pack", "file:./my-pack"]) {
      const calls: Call[] = [];
      await run(
        client(
          {
            "POST /api/packs/inspect": view(),
            "POST /api/packs/cancel": { ok: true },
          },
          calls,
        ),
        ["add", source],
        () => false,
      );
      const expected = join(process.cwd(), "my-pack");
      expect(calls[0]?.body).toEqual({ source: source.startsWith("file:") ? `file:${expected}` : expected });
    }
  });

  it("add inspects, asks, then installs with the inspected token", async () => {
    const calls: Call[] = [];
    const api = client(
      { "POST /api/packs/inspect": view(), "POST /api/packs/install": { ok: true, installed: ["acme/x@1.1.0"], reloadProblems: ["w1"] } },
      calls,
    );
    await run(api, ["add", "github:acme/x@v1.1.0"]);
    expect(calls.map((c) => c.path)).toEqual(["/api/packs/inspect", "/api/packs/install"]);
    expect(calls[1]?.body).toEqual({ token: "sha256:abc", confirm: "sha256:abc" });
    expect(logs).toContain("installed acme/x@1.1.0");
    expect(logs).toContain("warning: w1");
  });

  it("add cancels when the user declines or when the pack has blocking problems", async () => {
    const calls: Call[] = [];
    const routes = { "POST /api/packs/inspect": view(), "POST /api/packs/cancel": { ok: true } };
    await run(client(routes, calls), ["add", "github:acme/x"], () => false);
    expect(calls.map((c) => c.path)).toEqual(["/api/packs/inspect", "/api/packs/cancel"]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    calls.length = 0;
    await run(client({ ...routes, "POST /api/packs/inspect": view({ problems: ["bad"] }) }, calls), ["add", "github:acme/x", "--yes"]);
    expect(calls.map((c) => c.path)).toEqual(["/api/packs/inspect", "/api/packs/cancel"]);
    expect(process.exitCode).toBe(1);
  });

  it("--yes confirms without asking", async () => {
    const calls: Call[] = [];
    const api = client(
      { "POST /api/packs/update": view(), "POST /api/packs/install": { ok: true, installed: [], reloadProblems: [] } },
      calls,
    );
    await run(api, ["update", "acme/x", "--yes"], () => {
      throw new Error("must not ask");
    });
    expect(calls[0]?.path).toBe("/api/packs/update");
    expect(calls[1]?.path).toBe("/api/packs/install");
  });

  it("restore, outdated, verify, list, remove, config and search talk to the daemon", async () => {
    const calls: Call[] = [];
    const api = client(
      {
        "POST /api/packs/restore": { upToDate: true },
        "GET /api/packs/outdated": { items: [{ id: "a/b", scope: "user", current: "1.0.0", latest: null, newer: false }] },
        "GET /api/packs/verify": { results: [{ id: "a/b", version: "1.0.0", ok: false, problems: ["x"] }] },
        "GET /api/packs": {
          packs: [{ id: "a/b", version: "1.0.0", tier: "user", status: "active", description: "d", warnings: [] }],
          problems: ["pw"],
        },
        "DELETE /api/packs/a/b": { ok: true, removed: ["a/b"], reloadProblems: [] },
        "PUT /api/packs/a/b/settings": { ok: true, path: "/home/config.yaml", reloadProblems: [] },
        "GET /api/packs/search": { results: [{ id: "a/b", source: "github:a/b", description: "d" }], problems: ["idx"] },
      },
      calls,
    );
    await run(api, ["restore"]);
    await run(api, ["outdated"]);
    await run(api, ["verify"]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await run(api, ["list"]);
    await run(api, ["remove", "a/b", "--force"]);
    await run(api, ["config", "a/b", "--disable", "--json", '{"q":1}']);
    await run(api, ["search", "b", "--index", "http://idx/i.json", "--no-github"]);
    expect(logs).toEqual(
      expect.arrayContaining([
        "everything in packs.lock is already installed",
        "a/b  1.0.0  up to date",
        "FAILED   a/b@1.0.0: x",
        "a/b@1.0.0  user  d",
        "warning: pw",
        "removed a/b",
        "saved /home/config.yaml",
        "a/b  github:a/b  d",
        "warning: idx",
      ]),
    );
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/api/packs/a/b?force=true");
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: false, config: { q: 1 } });
    expect(calls.at(-1)?.path).toContain("index=http%3A%2F%2Fidx%2Fi.json");
    expect(calls.at(-1)?.path).toContain("github=false");
  });

  it("validate, test and publish send the resolved directory", async () => {
    const calls: Call[] = [];
    const api = client(
      {
        "POST /api/packs/validate": { ok: false, files: 1, problems: ["p"], warnings: [], report: null },
        "POST /api/packs/test": { ok: true, problems: [], results: [{ name: "a", ok: true, failures: [], durationMs: 1 }] },
        "POST /api/packs/publish": {
          ok: true,
          id: "a/b",
          version: "1.0.0",
          tag: "v1.0.0",
          created: false,
          commit: "c",
          problems: [],
          next: [],
        },
      },
      calls,
    );
    await run(api, ["validate", "/abs/pack"]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await run(api, ["test", "/abs/pack"]);
    await run(api, ["publish", "/abs/pack", "--tag", "t1", "--dry-run"]);
    expect(calls.map((c) => c.body)).toEqual([
      { path: "/abs/pack" },
      { path: "/abs/pack" },
      { path: "/abs/pack", tag: "t1", dryRun: true },
    ]);
    expect(logs).toContain("pass  a  (1 ms)");
  });

  it("config rejects conflicting flags and a non-object --json", async () => {
    await expect(run(client({}, []), ["config", "a/b", "--enable", "--disable"])).rejects.toThrow(/choose/);
    expect(() => parseJsonObject("[1]")).toThrow(/JSON object/);
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
  });
});

describe("scope and scaffold", () => {
  it("project scope needs a git repository", () => {
    expect(scopeOf({})).toEqual({});
    const dir = mkdtempSync(join(tmpdir(), "arise-cli-pack-"));
    expect(() => scopeOf({ project: true, repo: dir })).toThrow(/not a git repository/);
    mkdirSync(join(dir, ".git"));
    expect(scopeOf({ project: true, repo: dir })).toEqual({ scope: "project", repo: dir });
  });

  it("init writes a skeleton that names its action after the pack", () => {
    const parent = mkdtempSync(join(tmpdir(), "arise-cli-owner-"));
    const made = scaffoldPack(join(parent, "My Pack"), undefined);
    expect(made.id).toMatch(/^[a-z0-9-]+\/my-pack$/);
    expect(existsSync(join(made.dir, "scripts", "hello.sh"))).toBe(true);
    expect(readFileSync(join(made.dir, "arise-pack.yaml"), "utf8")).toContain("version: 0.1.0");
    expect(readFileSync(join(made.dir, "actions", "my-pack.hello.yaml"), "utf8")).toContain("scripts/hello.sh");
    for (const file of made.files.filter((path) => path.endsWith(".yaml")))
      expect(readFileSync(join(made.dir, file), "utf8")).not.toContain("yaml-language-server");
    expect(() => scaffoldPack(made.dir, undefined)).toThrow(/not empty/);
    expect(() => scaffoldPack(join(parent, "x"), "Bad Id")).toThrow(/owner\/name/);
    const given = scaffoldPack(join(parent, "other"), "acme/other");
    expect(given.id).toBe("acme/other");
    writeFileSync(join(parent, "marker"), "");
  });

  it("init through the command prints the created files", async () => {
    const parent = mkdtempSync(join(tmpdir(), "arise-cli-init-"));
    await run(client({}, []), ["init", join(parent, "p"), "--id", "acme/p"]);
    expect(logs[0]).toContain("created acme/p");
    log.mockClear();
  });
});
