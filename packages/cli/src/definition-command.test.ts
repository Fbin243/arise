import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { definitionCommand, scriptFileCommand } from "./definition-command.js";
import { registerLocalApproval, runOutput } from "./output.js";

interface Observed {
  method: string;
  path: string;
  scope: string | null;
  repo: string | null;
  limit: string | null;
  body: unknown;
}

let dir = "";
const requests: Observed[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:12345" });
let responseStatus = 200;
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-token",
    async (requestInput, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") !== "Bearer fixture-token") return Response.json({ error: "unauthorized" }, { status: 401 });
      const url = new URL(requestInput instanceof Request ? requestInput.url : String(requestInput));
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      const observed = {
        method: init?.method ?? "GET",
        path: url.pathname,
        scope: url.searchParams.get("scope"),
        repo: url.searchParams.get("repo"),
        limit: url.searchParams.get("limit"),
        body,
      };
      requests.push(observed);
      if (responseStatus !== 200)
        return Response.json({ error: "definition rejected", problems: ["exact validation problem"] }, { status: responseStatus });
      return Response.json({ ...observed, reloadProblems: ["unrelated existing problem"] });
    },
  ),
});
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "arise-definition-command-"));
});

beforeEach(() => {
  requests.length = 0;
  responseStatus = 200;
  registerLocalApproval();
  log = spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  log.mockRestore();
  registerLocalApproval();
  process.exitCode = 0;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function input(name: string, value: unknown): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, JSON.stringify(value));
  return path;
}

const definition = definitionCommand(client);
const files = scriptFileCommand(client);
const project = ["--scope", "project", "--repo", "/fixture/repository"];
const user = ["--scope", "user"];

describe("definition authoring commands", () => {
  for (const kind of ["actions", "events", "watchers"]) {
    test(`${kind} uses all four named routes with exact scope and approved bodies`, async () => {
      const selected = ["--kind", kind, ...project];
      const path = await input(`${kind}.json`, { value: { description: "fixture" } });
      let approvals = 0;
      registerLocalApproval(async (request) => {
        approvals++;
        expect(request.operation).toBe(approvals === 1 ? "definition_save" : "definition_delete");
        expect(request.target).toMatchObject({
          param: { kind, id: "fixture.ready" },
          query: { scope: "project", repo: "/fixture/repository" },
        });
        expect(requests.length).toBe(approvals + 1);
        await Promise.resolve();
        return true;
      });
      await runCommand(definition, { rawArgs: ["list", ...selected, "--limit", "7"] });
      await runCommand(definition, { rawArgs: ["get", "fixture.ready", ...selected] });
      await runCommand(definition, { rawArgs: ["save", "fixture.ready", ...selected, "--input", path] });
      await runCommand(definition, { rawArgs: ["delete", "fixture.ready", ...selected] });
      expect(approvals).toBe(2);
      expect(requests.map((request) => request.method)).toEqual(["GET", "GET", "PUT", "DELETE"]);
      expect(requests[0]).toMatchObject({ path: `/api/definitions/${kind}`, scope: "project", repo: "/fixture/repository", limit: "7" });
      expect(requests[2]).toMatchObject({ path: `/api/definitions/${kind}/fixture.ready`, body: { value: { description: "fixture" } } });
    });
  }

  test("raw saves preserve YAML text and reload problems without inventing success", async () => {
    const path = await input("raw.json", { raw: "description: exact\n" });
    registerLocalApproval(async () => true);
    await runCommand(definition, { rawArgs: ["save", "fixture.ready", "--kind", "actions", ...user, "--input", path] });
    expect(requests[0]?.body).toEqual({ raw: "description: exact\n" });
    expect(log.mock.calls[0]?.[0]).toContain("unrelated existing problem");
    expect(requests[0]?.repo).toBeNull();
  });

  for (const value of [{}, { raw: "x", value: {} }, { raw: 7 }, { value: [] }, { unexpected: true }, []]) {
    test(`rejects invalid definition input ${JSON.stringify(value)} before approval or HTTP`, async () => {
      const path = await input("invalid.json", value);
      let approvals = 0;
      registerLocalApproval(async () => {
        approvals++;
        return true;
      });
      await expect(
        runCommand(definition, { rawArgs: ["save", "fixture.ready", "--kind", "actions", ...user, "--input", path] }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(requests).toHaveLength(0);
      expect(approvals).toBe(0);
    });
  }

  test("malformed and unreadable JSON never reaches HTTP", async () => {
    const path = join(dir, "malformed.json");
    await writeFile(path, "{");
    for (const file of [path, join(dir, "missing")]) {
      await expect(
        runCommand(definition, { rawArgs: ["save", "fixture.ready", "--kind", "events", ...user, "--input", file] }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(requests).toHaveLength(0);
  });

  test("preserves server rejection status and problem details", async () => {
    responseStatus = 422;
    await expect(runCommand(definition, { rawArgs: ["get", "fixture", "--kind", "events", ...user] })).rejects.toMatchObject({
      status: 422,
      problems: ["exact validation problem"],
    });
    expect(requests).toHaveLength(1);
  });
});

describe("script file authoring commands", () => {
  test("lists, gets, saves UTF-8 files and deletes via authenticated HTTP", async () => {
    const path = join(dir, "fixture.sh");
    await writeFile(path, "printf 'héllo'\n");
    const approvals: string[] = [];
    registerLocalApproval(async (request) => {
      approvals.push(request.operation);
      expect(request.target).toMatchObject({ param: { id: "fixture.sh" }, query: { scope: "user" } });
      return true;
    });
    await runCommand(files, { rawArgs: ["list", ...user] });
    await runCommand(files, { rawArgs: ["get", "fixture.sh", ...user] });
    await runCommand(files, { rawArgs: ["save", "fixture.sh", ...user, "--file", path, "--executable", "true"] });
    await runCommand(files, { rawArgs: ["delete", "fixture.sh", ...user] });
    expect(approvals).toEqual(["script_file_save", "script_file_delete"]);
    expect(requests.map((request) => [request.method, request.path])).toEqual([
      ["GET", "/api/script-files"],
      ["GET", "/api/script-files/fixture.sh"],
      ["PUT", "/api/script-files/fixture.sh"],
      ["DELETE", "/api/script-files/fixture.sh"],
    ]);
    expect(requests[0]?.limit).toBe("100");
    expect(requests[2]?.body).toEqual({ content: "printf 'héllo'\n", executable: true });
  });

  test("JSON content requires an explicit boolean and supports nonexecutable empty text", async () => {
    const path = await input("file.json", { content: "", executable: false });
    registerLocalApproval(async () => true);
    await runCommand(files, { rawArgs: ["save", "fixture.txt", ...project, "--input", path] });
    expect(requests[0]?.body).toEqual({ content: "", executable: false });
    expect(requests[0]?.repo).toBe("/fixture/repository");
  });

  for (const value of [
    { content: "x" },
    { executable: true },
    { content: "x", executable: "false" },
    { content: "x", executable: true, extra: 1 },
    { content: "\ud800", executable: false },
  ]) {
    test(`rejects invalid script JSON ${JSON.stringify(value)}`, async () => {
      const path = await input("invalid-file.json", value);
      await expect(runCommand(files, { rawArgs: ["save", "fixture.sh", ...user, "--input", path] })).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
      expect(requests).toHaveLength(0);
    });
  }

  test("file mode refuses implicit executable, invalid UTF-8, missing files and mixed inputs", async () => {
    const path = join(dir, "bad-utf8");
    await writeFile(path, new Uint8Array([0xff]));
    const json = await input("mixed.json", { content: "x", executable: false });
    for (const flags of [
      ["--file", path],
      ["--file", path, "--executable", "yes"],
      ["--file", path, "--executable", "false"],
      ["--file", join(dir, "absent"), "--executable", "true"],
      ["--input", json, "--file", path],
      ["--input", json, "--executable", "false"],
    ]) {
      await expect(runCommand(files, { rawArgs: ["save", "fixture.sh", ...user, ...flags] })).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }
    expect(requests).toHaveLength(0);
  });
});

describe("authoring boundaries", () => {
  for (const command of [definition, files]) {
    const kind = command === definition ? ["--kind", "actions"] : [];
    const label = command === definition ? "definition" : "script file";
    for (const flags of [
      ["--scope", ""],
      ["--scope", "builtin"],
      [...user, "--repo", "unexpected"],
      [...project, "--repo", ""],
      [...user, "--confirm"],
    ]) {
      test(`rejects invalid scope or bypass ${JSON.stringify(flags)} for ${label}`, async () => {
        await expect(runCommand(command, { rawArgs: ["delete", "fixture.ready", ...kind, ...flags] })).rejects.toMatchObject({
          code: "INVALID_INPUT",
        });
        expect(requests).toHaveLength(0);
      });
    }
    for (const id of ["../fixture", "/fixture", "two..dots", "a/b", "a\\b", "a".repeat(129), ""]) {
      test(`rejects non-basename ${JSON.stringify(id)} for ${label}`, async () => {
        await expect(runCommand(command, { rawArgs: ["delete", id, ...kind, ...user] })).rejects.toThrow();
        expect(requests).toHaveLength(0);
      });
    }
    test(`missing broker, denied broker and JSON mode never mutate ${label}`, async () => {
      const rawArgs = ["delete", "fixture.ready", ...kind, ...user];
      await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
      registerLocalApproval(async () => false);
      await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
      let approvals = 0;
      registerLocalApproval(async () => {
        approvals++;
        return true;
      });
      await runOutput(true, () => runCommand(command, { rawArgs }));
      expect(requests).toHaveLength(0);
      expect(approvals).toBe(0);
      expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
    });
    test(`list limit and explicit scope are validated for ${label}`, async () => {
      for (const limit of ["0", "201", "1.5", "NaN"]) {
        await expect(runCommand(command, { rawArgs: ["list", ...kind, ...user, "--limit", limit] })).rejects.toMatchObject({
          code: "INVALID_INPUT",
        });
      }
      await expect(runCommand(command, { rawArgs: ["list", ...kind] })).rejects.toThrow();
      expect(requests).toHaveLength(0);
    });
  }

  test("invalid kind is refused and JSON reads record the complete HTTP result", async () => {
    await expect(runCommand(definition, { rawArgs: ["list", "--kind", "scripts", ...user] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await runOutput(true, () => runCommand(files, { rawArgs: ["list", ...user] }));
    expect(log.mock.calls.at(-1)?.[0]).toContain('"data":');
    expect(log.mock.calls.at(-1)?.[0]).toContain("unrelated existing problem");
    expect(requests).toHaveLength(1);
  });

  test("valid saves await approval and JSON mode never invokes the broker", async () => {
    const definitionPath = await input("blocked-definition.json", { raw: "description: fixture\n" });
    const scriptPath = await input("blocked-script.json", { content: "fixture", executable: false });
    const commands = [
      { command: definition, rawArgs: ["save", "fixture.ready", "--kind", "actions", ...user, "--input", definitionPath] },
      { command: files, rawArgs: ["save", "fixture.sh", ...user, "--input", scriptPath] },
    ];
    for (const selected of commands) {
      registerLocalApproval();
      await expect(runCommand(selected.command, { rawArgs: selected.rawArgs })).rejects.toMatchObject({
        code: "CONFIRMATION_REQUIRED",
      });
      registerLocalApproval(async () => {
        throw new Error("JSON must not request interactive approval");
      });
      await runOutput(true, () => runCommand(selected.command, { rawArgs: selected.rawArgs }));
      expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
    }
    expect(requests).toHaveLength(0);
  });

  test("mutation rejects server errors unchanged and cannot change the approved target", async () => {
    const path = await input("rejected.json", { value: { description: "fixture" } });
    const rawArgs = ["save", "fixture.ready", "--kind", "actions", ...user, "--input", path];
    registerLocalApproval(async () => true);
    responseStatus = 422;
    await expect(runCommand(definition, { rawArgs })).rejects.toMatchObject({ status: 422, problems: ["exact validation problem"] });
    expect(requests).toHaveLength(1);
    registerLocalApproval(async (request) => {
      if (typeof request.target !== "object" || request.target === null || !("param" in request.target)) throw new Error("Missing target");
      const param: unknown = request.target.param;
      if (typeof param !== "object" || param === null || !("id" in param)) throw new Error("Missing ID");
      param.id = "changed";
      return true;
    });
    await expect(runCommand(definition, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(requests).toHaveLength(1);
  });
});
