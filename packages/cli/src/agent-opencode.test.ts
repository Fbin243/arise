import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile, link } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectOpenCode,
  previewOpenCodeConfig,
  openCodeConfigEvidence,
  type OpenCodeConnectionOptions,
  type OpenCodeSelection,
} from "./agent-opencode.js";

let root: string;
let options: OpenCodeConnectionOptions;
let selection: OpenCodeSelection;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "arise opencode fixture ")));
  const user = join(root, "HOME with spaces");
  const project = join(root, "project");
  const source = join(root, "source");
  const config = join(user, "XDG config", "client.jsonc");
  await Promise.all([mkdir(join(user, "XDG config"), { recursive: true }), mkdir(project), mkdir(source)]);
  await writeFile(config, '{ /* untouched */ "skills": ["local"], "mcp": {"servers": {}} }\n', { mode: 0o600 });
  options = {
    roots: { user, project, source },
    executable: join(root, "installed binary", "arise"),
    ariseHome: join(user, "arise data"),
    apiUrl: "http://127.0.0.1:19876",
  };
  selection = { configPath: config, clientVersion: "2.3.2", scope: "user" };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("explicit OpenCode 2.3.2 connection adapter", () => {
  test("previews offline with exact evidence and no filesystem changes or tokens", async () => {
    const before = await readFile(selection.configPath, "utf8");
    const result = await connectOpenCode(options, selection);
    expect(result.supportedAdapter).toBe(true);
    expect(result.applied).toBe(false);
    expect(await readFile(selection.configPath, "utf8")).toBe(before);
    expect(JSON.stringify(result)).not.toContain("API_TOKEN");
    expect(result.evidence.version).toBe("2.3.2");
    expect(result.evidence.references).toContain("@opencode/schema/dist/config.js:120-124");
    expect("server" in result && result.server.command).toEqual([options.executable, "mcp", "serve"]);
    expect("server" in result && result.server.environment).toEqual({
      ARISE_HOME: join(options.roots.user, "arise data"),
      ARISE_API_URL: "http://127.0.0.1:19876",
    });
  });

  test("requires hash-bound trusted authorization and writes atomic private backup", async () => {
    const before = await readFile(selection.configPath, "utf8");
    const preview = await connectOpenCode(options, selection);
    if (!("approval" in preview)) throw new Error("Expected supported preview");
    let calls = 0;
    options.authorize = async (request) => {
      calls++;
      expect(request.operation).toBe("connect");
      expect(request.dest).toBe(selection.configPath);
      expect(request.requestHash).toBe(preview.approval);
      expect(request.files).toEqual(preview.files);
      return true;
    };
    const result = await connectOpenCode(options, { ...selection, apply: true, approval: preview.approval });
    if (!("backup" in result) || !result.backup) throw new Error("Expected private backup");
    expect(calls).toBe(1);
    expect(result.applied).toBe(true);
    expect(await readFile(result.backup, "utf8")).toBe(before);
    expect((await stat(result.backup)).mode & 0o777).toBe(0o600);
    expect((await stat(selection.configPath)).mode & 0o777).toBe(0o600);
    const content = await readFile(selection.configPath, "utf8");
    expect(content).toContain("/* untouched */");
    expect(content).toContain('"skills": ["local"]');
    expect(previewOpenCodeConfig(content, options, "2.3.2").changed).toBe(false);
    expect((await connectOpenCode(options, { ...selection, apply: true })).applied).toBe(false);
    expect(calls).toBe(1);
  });

  test("rejects absent, stale, denied, or model-only consent", async () => {
    const preview = await connectOpenCode(options, selection);
    if (!("approval" in preview)) throw new Error("Expected supported preview");
    await expect(connectOpenCode(options, { ...selection, apply: true })).rejects.toThrow("hash");
    await expect(connectOpenCode(options, { ...selection, apply: true, approval: preview.approval })).rejects.toThrow("trusted");
    options.authorize = async () => false;
    await expect(connectOpenCode(options, { ...selection, apply: true, approval: preview.approval })).rejects.toThrow("denied");
    await expect(connectOpenCode(options, { ...selection, apply: true, dryRun: true })).rejects.toThrow("mutually");
    await writeFile(selection.configPath, "{}");
    await expect(connectOpenCode(options, { ...selection, apply: true, approval: preview.approval })).rejects.toThrow("hash");
    expect(await readFile(selection.configPath, "utf8")).toBe("{}");
  });

  test("fails closed if approved file changes during trusted authorization", async () => {
    const preview = await connectOpenCode(options, selection);
    if (!("approval" in preview)) throw new Error("Expected supported preview");
    options.authorize = async () => {
      await writeFile(selection.configPath, '{"userEdit":true}');
      return true;
    };
    await expect(connectOpenCode(options, { ...selection, apply: true, approval: preview.approval })).rejects.toThrow("changed");
    expect(await readFile(selection.configPath, "utf8")).toBe('{"userEdit":true}');
  });

  test("rejects symlink replacement during approval and preserves both target and link", async () => {
    const preview = await connectOpenCode(options, selection);
    if (!("approval" in preview)) throw new Error("Expected supported preview");
    const target = join(options.roots.user, "outside.json");
    await writeFile(target, '{"keep":true}');
    options.authorize = async () => {
      await rm(selection.configPath);
      await symlink(target, selection.configPath);
      return true;
    };
    await expect(connectOpenCode(options, { ...selection, apply: true, approval: preview.approval })).rejects.toThrow("Symbolic");
    expect(await readFile(target, "utf8")).toBe('{"keep":true}');
  });

  test("rejects invalid UTF-8 and oversized files before interpreting configuration", async () => {
    await writeFile(selection.configPath, Buffer.from([0x7b, 0xff, 0x7d]));
    await expect(connectOpenCode(options, selection)).rejects.toThrow();
    await writeFile(selection.configPath, "\ufeff{}");
    await expect(connectOpenCode(options, selection)).rejects.toThrow();
    expect(await readFile(selection.configPath, "utf8")).toBe("\ufeff{}");
    await writeFile(selection.configPath, " ".repeat(1_048_577));
    await expect(connectOpenCode(options, selection)).rejects.toThrow("size");
    expect((await stat(selection.configPath)).size).toBe(1_048_577);
  });

  test.each(["2.3.0", "2.3.1", "2.3.3", "2.4.0", "2.3.2-beta.1", "v2.3.2", ""])(
    "unsupported version %s returns exact manual fallback without reading path",
    async (clientVersion) => {
      const input = { ...selection, clientVersion, configPath: join(root, "not present") };
      const result = await connectOpenCode(options, input);
      expect(result.supportedAdapter).toBe(false);
      expect(result.manual).toBe(true);
      expect("command" in result && result.command).toEqual([options.executable, "mcp", "serve"]);
      await expect(connectOpenCode(options, { ...input, apply: true })).rejects.toThrow("Unverified");
      expect(() => previewOpenCodeConfig("{}", options, clientVersion)).toThrow("Unverified");
    },
  );

  test("rejects source, outside-scope, relative, traversal, unsupported, missing and linked paths", async () => {
    for (const configPath of [
      join(options.roots.source, "a.json"),
      join(root, "a.json"),
      "relative.json",
      `${options.roots.user}/../a.json`,
    ]) {
      await expect(connectOpenCode(options, { ...selection, configPath })).rejects.toThrow();
    }
    const sourceOptions = { ...options, roots: { ...options.roots, user: root } };
    await expect(connectOpenCode(sourceOptions, { ...selection, configPath: join(options.roots.source, "client.json") })).rejects.toThrow(
      "Source-tree",
    );
    await expect(connectOpenCode(options, { ...selection, configPath: join(options.roots.user, "a.toml") })).rejects.toThrow("JSON");
    await expect(connectOpenCode(options, { ...selection, configPath: join(options.roots.user, "missing.json") })).rejects.toThrow();
    const linked = join(options.roots.user, "linked.json");
    await symlink(selection.configPath, linked);
    await expect(connectOpenCode(options, { ...selection, configPath: linked })).rejects.toThrow("Symbolic");
    const hard = join(options.roots.user, "hard.json");
    await link(selection.configPath, hard);
    await expect(connectOpenCode(options, { ...selection, configPath: hard })).rejects.toThrow("Hard-linked");
  });

  test("rejects a symlinked parent and conflicting configuration without replacing it", async () => {
    const alias = join(options.roots.user, "alias");
    await symlink(join(options.roots.user, "XDG config"), alias);
    await expect(connectOpenCode(options, { ...selection, configPath: join(alias, "client.jsonc") })).rejects.toThrow("Symbolic");
    const conflict = '{"mcp":{"servers":{"arise":{"type":"remote","url":"https://example.test"}}}}';
    await writeFile(selection.configPath, conflict);
    await expect(connectOpenCode(options, selection)).rejects.toThrow("conflicts");
    expect(await readFile(selection.configPath, "utf8")).toBe(conflict);
  });

  test("supports explicitly selected project document, never discovery", async () => {
    const configPath = join(options.roots.project, "chosen.json");
    await writeFile(configPath, "{}");
    const result = await connectOpenCode(options, { ...selection, configPath, scope: "project" });
    expect(result.supportedAdapter).toBe(true);
    expect("configPath" in result && result.configPath).toBe(configPath);
    expect(openCodeConfigEvidence.location).toContain("no discovery");
  });

  test.each([
    "https://attacker.test",
    "http://user:secret@localhost",
    "http://localhost?token=fixture",
    "http://localhost/path",
    "http://localhost#fragment",
    "file:///tmp/daemon",
  ])("rejects credential-bearing or non-loopback origin %s", (apiUrl) => {
    expect(() => previewOpenCodeConfig("{}", { ...options, apiUrl }, "2.3.2")).toThrow("loopback");
  });

  test("rejects relative executable/home and omits unspecified environment", () => {
    expect(() => previewOpenCodeConfig("{}", { ...options, executable: "arise" }, "2.3.2")).toThrow("absolute");
    expect(() => previewOpenCodeConfig("{}", { ...options, ariseHome: "data" }, "2.3.2")).toThrow("absolute");
    expect(previewOpenCodeConfig("{}", { executable: "/opt/arise" }, "2.3.2").content).toContain('"environment": {}');
  });
});
