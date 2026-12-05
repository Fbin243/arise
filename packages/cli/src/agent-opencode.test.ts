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
  selection = { configPath: config, clientVersion: "1.0.0", scope: "user" };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("explicit OpenCode connection adapter", () => {
  test("previews offline with exact evidence and no filesystem changes or tokens", async () => {
    const before = await readFile(selection.configPath, "utf8");
    const result = await connectOpenCode(options, selection);
    expect(result.supportedAdapter).toBe(true);
    expect(result.applied).toBe(false);
    expect(await readFile(selection.configPath, "utf8")).toBe(before);
    expect(JSON.stringify(result)).not.toContain("API_TOKEN");
    expect("server" in result && result.server.command).toEqual([options.executable, "mcp", "serve"]);
    expect("server" in result && result.server.environment).toEqual({
      ARISE_HOME: join(options.roots.user, "arise data"),
      ARISE_API_URL: "http://127.0.0.1:19876",
    });
  });

  test("applies directly and writes atomic private backup", async () => {
    const before = await readFile(selection.configPath, "utf8");
    const result = await connectOpenCode(options, { ...selection, apply: true });
    if (!("backup" in result) || !result.backup) throw new Error("Expected private backup");
    expect(result.applied).toBe(true);
    expect(await readFile(result.backup, "utf8")).toBe(before);
    expect((await stat(result.backup)).mode & 0o777).toBe(0o600);
    expect((await stat(selection.configPath)).mode & 0o777).toBe(0o600);
    const content = await readFile(selection.configPath, "utf8");
    expect(content).toContain("/* untouched */");
    expect(content).toContain('"skills": ["local"]');
    expect(previewOpenCodeConfig(content, options).changed).toBe(false);
    expect((await connectOpenCode(options, { ...selection, apply: true })).applied).toBe(false);
  });

  test("rejects apply combined with dry-run", async () => {
    await expect(connectOpenCode(options, { ...selection, apply: true, dryRun: true })).rejects.toThrow("mutually");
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

  test.each(["1.0.0", "2.4.2", "v9", ""])("any client version %s previews the same connection", async (clientVersion) => {
    const result = await connectOpenCode(options, { ...selection, clientVersion });
    expect(result.supportedAdapter).toBe(true);
    expect(result.clientVersion).toBe(clientVersion);
    expect("server" in result && result.server.command).toEqual([options.executable, "mcp", "serve"]);
  });

  test("rejects source, outside-scope, relative, traversal, unsupported, missing and linked paths", async () => {
    const sourceConfig = join(root, "source", "client.json");
    for (const configPath of [sourceConfig, join(root, "a.json"), "relative.json", `${options.roots.user}/../a.json`]) {
      await expect(connectOpenCode(options, { ...selection, configPath })).rejects.toThrow();
    }
    const sourceOptions = { ...options, roots: { ...options.roots, user: root } };
    await expect(connectOpenCode(sourceOptions, { ...selection, configPath: sourceConfig })).rejects.toThrow("Source-tree");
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

  test.each([undefined, "{invalid"])("accepts a CLI-shaped project without Arise package metadata (%s)", async (metadata) => {
    const project = options.roots.project;
    const cli = join(project, "packages/cli/src");
    await mkdir(cli, { recursive: true });
    await writeFile(join(cli, "main.ts"), "export {};\n");
    if (metadata !== undefined) await writeFile(join(project, "package.json"), metadata);
    const configPath = join(project, "chosen.json");
    await writeFile(configPath, "{}");
    const result = await connectOpenCode(
      { ...options, roots: { ...options.roots, source: undefined } },
      { ...selection, configPath, scope: "project" },
    );
    expect(result).toMatchObject({ configPath, changed: true });
  });

  test.each([
    "https://attacker.test",
    "http://user:secret@localhost",
    "http://localhost?token=fixture",
    "http://localhost/path",
    "http://localhost#fragment",
    "file:///tmp/daemon",
  ])("rejects credential-bearing or non-loopback origin %s", (apiUrl) => {
    expect(() => previewOpenCodeConfig("{}", { ...options, apiUrl })).toThrow("loopback");
  });

  test("rejects relative executable/home and omits unspecified environment", () => {
    expect(() => previewOpenCodeConfig("{}", { ...options, executable: "arise" })).toThrow("absolute");
    expect(() => previewOpenCodeConfig("{}", { ...options, ariseHome: "data" })).toThrow("absolute");
    expect(previewOpenCodeConfig("{}", { executable: "/opt/arise" }).content).toContain('"environment": {}');
  });
});
