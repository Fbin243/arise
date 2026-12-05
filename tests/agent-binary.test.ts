import { expect, test } from "bun:test";
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readAgentSkills } from "../packages/cli/src/bundle-assets.js";
import { assetSources, assetsHash, collectAssets, renderEntry } from "../scripts/embed-assets.js";
import {
  type OnboardingFixture,
  cliStatus,
  onboardingConfig,
  onboardingPipeline,
  ready,
  startOnboarding,
  stopOnboarding,
} from "./fixtures/agent-onboarding.js";

const source = resolve(import.meta.dir, "..");
const requestJson = '{"text":"Verify local setup","source":"cli"}';
const stdinExample = `printf '%s\\n' '${requestJson}' | arise quest submit --input - --json`;
const fileExample = "arise quest submit --input request.json --json";
const commandTimeoutMs = 30_000;

async function binaryFixture(): Promise<{ root: string; binary: string }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise agent binary ")));
  const binary = join(root, "arise");
  const dashboard = join(root, "index.html");
  await writeFile(dashboard, '<div id="root"></div>');
  const files = {
    ...collectAssets(assetSources(source).filter((asset) => asset.prefix !== "dashboard")),
    "dashboard/index.html": dashboard,
  };
  const entry = join(root, "entry.ts");
  await writeFile(
    entry,
    renderEntry({
      files,
      hash: assetsHash(files),
      assetsModule: join(source, "packages/server/src/boot/assets.ts"),
      mainModule: join(source, "packages/cli/src/main.ts"),
      runnerModule: Bun.resolveSync("citty", join(source, "packages/cli")),
      agentAssetsModule: join(source, "packages/cli/src/bundle-assets.ts"),
      mcpModule: join(source, "packages/mcp/src/index.ts"),
      mcpCommandModule: join(source, "packages/cli/src/mcp-command.ts"),
      useCliRunner: true,
      workerModule: join(source, "packages/server/src/upgrade/worker-main.ts"),
      recoveryModule: join(source, "packages/server/src/upgrade/recovery-main.ts"),
    }),
  );
  const build = Bun.spawn([process.execPath, "build", "--compile", "--minify", "--sourcemap=none", entry, "--outfile", binary], {
    cwd: source,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw new Error(`Isolated host binary compilation failed: ${errors}`);
  return { root, binary };
}

async function commandOutput(command: string[], cwd: string, env: Record<string, string>) {
  const child = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: commandTimeoutMs });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, code, signal: child.signalCode };
}

async function binaryCommand(binary: string, args: string[], cwd: string, env: Record<string, string>) {
  const { stdout, stderr, code, signal } = await commandOutput([binary, ...args], cwd, env);
  if (stdout.trim() === "")
    throw new Error(`No JSON output from ${args[0] ?? "binary"} command (exit ${code}, signal ${signal ?? "none"})`);
  const body: unknown = JSON.parse(stdout);
  return { body, stdout, stderr, code };
}

const originalConfig = '{\n  // keep this comment\n  "skills": ["local"],\n  "mcp": { "servers": { "other": { "type": "local" } } }\n}\n';
const scopes = ["user", "project"] as const;
type Scope = (typeof scopes)[number];

function offlineAgent(binary: string, home: string, project: string, ariseHome = join(home, ".arise")) {
  const env = { HOME: home, ARISE_HOME: ariseHome, ARISE_API_URL: "http://127.0.0.1:1", PATH: "/usr/bin:/bin" };
  return {
    connect: (scope: Scope, config: string, mode: string) =>
      binaryCommand(
        binary,
        ["agent", "connect", "--agent", "opencode", "--scope", scope, "--config", config, "--client-version", "1.0.0", mode, "--json"],
        project,
        env,
      ),
    skills: (scope: Scope, dest: string, mode: string, operation = "install") =>
      binaryCommand(
        binary,
        ["agent", "skills", operation, "--agent", "opencode", "--scope", scope, "--dest", dest, mode, "--json"],
        project,
        env,
      ),
  };
}

async function writeCheckoutMarkers(directory: string, name: string): Promise<void> {
  const cliSource = join(directory, "packages/cli/src");
  await mkdir(cliSource, { recursive: true });
  await writeFile(join(cliSource, "main.ts"), "export {};\n");
  await writeFile(join(directory, "package.json"), JSON.stringify({ name }));
}

async function exerciseOfflineSetup(artifact: { root: string; binary: string }) {
  const home = join(artifact.root, "home");
  const project = join(artifact.root, "project");
  await mkdir(home);
  await mkdir(join(project, ".git"), { recursive: true });
  await writeCheckoutMarkers(project, "ordinary-project");
  const agent = offlineAgent(artifact.binary, home, project);
  return Promise.all(
    scopes.map(async (scope) => {
      const directory = scope === "user" ? home : project;
      const config = join(directory, "opencode.jsonc");
      const dest = join(directory, "exported skills");
      await writeFile(config, originalConfig);
      const originalEntries = (await readdir(directory)).sort();
      const previewConnect = await agent.connect(scope, config, "--dry-run");
      const previewSkills = await agent.skills(scope, dest, "--dry-run");
      expect(await readFile(config)).toEqual(Buffer.from(originalConfig));
      expect((await readdir(directory)).sort()).toEqual(originalEntries);
      const applyConnect = await agent.connect(scope, config, "--apply");
      const applySkills = await agent.skills(scope, dest, "--apply");
      return { scope, config, dest, directory, previewConnect, previewSkills, applyConnect, applySkills, agent };
    }),
  );
}

test("host binary previews and applies offline agent setup in both scopes", async () => {
  const artifact = await binaryFixture();
  try {
    const results = await exerciseOfflineSetup(artifact);
    const commands = results.flatMap(({ previewConnect, previewSkills, applyConnect, applySkills }) => [
      previewConnect,
      previewSkills,
      applyConnect,
      applySkills,
    ]);
    expect(commands.map(({ code, body }) => ({ code, body }))).toEqual(
      commands.map(() => ({ code: 0, body: { data: expect.any(Object) } })),
    );
    const bundle = await readAgentSkills({ root: join(source, "defaults/agent-skills") });
    const files = bundle.flatMap(({ name, files: bundledFiles }) =>
      Object.entries(bundledFiles).map(([path, content]) => ({
        name: `${name}/${path}`,
        hash: Bun.CryptoHasher.hash("sha256", content, "hex"),
      })),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const { scope, config, dest, directory, previewConnect, previewSkills, applyConnect, applySkills, agent } of results) {
      const command = [artifact.binary, "mcp", "serve"];
      expect(previewConnect.body).toMatchObject({ data: { applied: false, changed: true, server: { command } } });
      expect(previewSkills.body).toMatchObject({ data: { applied: false, dest, files } });
      expect(applyConnect.body).toMatchObject({ data: { applied: true, changed: true, server: { command } } });
      const content = await readFile(config, "utf8");
      expect(content).toContain("// keep this comment");
      expect(JSON.parse(content.replace("// keep this comment", ""))).toMatchObject({
        skills: ["local"],
        mcp: { servers: { other: { type: "local" }, arise: { type: "local", command } } },
      });
      const backups = (await readdir(directory)).filter((entry) => entry.startsWith(".opencode.jsonc.arise-backup-"));
      expect(backups).toHaveLength(1);
      for (const backup of backups) expect(await readFile(join(directory, backup))).toEqual(Buffer.from(originalConfig));
      expect(applySkills.body).toMatchObject({ data: { applied: true, dest, files } });
      const manifest: unknown = await Bun.file(join(dest, ".arise-agent-skills.json")).json();
      expect(manifest).toEqual({ version: 1, agent: "opencode", scope, files });
      const verified = await agent.skills(scope, dest, "--dry-run", "verify");
      expect(verified.code).toBe(0);
      expect(verified.body).toMatchObject({ data: { owned: true, ok: true } });
    }
  } finally {
    await rm(artifact.root, { recursive: true, force: true });
  }
}, 120_000);

function expectRefusal(result: Awaited<ReturnType<typeof binaryCommand>>, message: string): void {
  expect(result.code).toBe(1);
  expect(result.body).toMatchObject({ error: { message: expect.stringContaining(message) } });
}

async function refuseActualCheckout(artifact: { root: string; binary: string }): Promise<void> {
  const nested = join(source, "packages/cli");
  const absent = join(nested, `${basename(artifact.root)}-guard`);
  const ariseHome = join(artifact.root, ".arise");
  const user = offlineAgent(artifact.binary, nested, artifact.root, ariseHome);
  const project = offlineAgent(artifact.binary, artifact.root, nested, ariseHome);
  expectRefusal(await user.connect("user", join(absent, "opencode.jsonc"), "--dry-run"), "Source-tree client configuration");
  expectRefusal(await user.skills("user", join(absent, "skills"), "--dry-run"), "Source-tree destinations");
  expectRefusal(await project.connect("project", join(absent, "opencode.jsonc"), "--dry-run"), "Source-tree client configuration");
  expectRefusal(await project.skills("project", join(absent, "skills"), "--dry-run"), "Source-tree destinations");
  await expect(readdir(absent)).rejects.toMatchObject({ code: "ENOENT" });
}

async function refuseUnsafeApplies(
  agent: ReturnType<typeof offlineAgent>,
  scope: Scope,
  directory: string,
  outside: string,
): Promise<void> {
  const checkout = join(directory, "checkout");
  await writeCheckoutMarkers(checkout, "arise-monorepo");
  const nested = join(checkout, "nested");
  await mkdir(nested);
  const checkoutConfig = join(nested, "opencode.jsonc");
  await writeFile(checkoutConfig, originalConfig);
  const alias = join(directory, "linked");
  await symlink(outside, alias);
  const hardConfig = join(directory, "hard.jsonc");
  const outsideConfig = join(outside, "opencode.jsonc");
  await link(outsideConfig, hardConfig);
  const unowned = join(directory, "unowned");
  const skill = join(unowned, "arise-setup/SKILL.md");
  await mkdir(join(unowned, "arise-setup"), { recursive: true });
  await writeFile(skill, "user-owned content\n");
  const before = (await readdir(directory, { recursive: true })).sort();

  for (const [path, message] of [
    [checkoutConfig, "Source-tree client configuration"],
    [outsideConfig, "selected scope root"],
    [`${directory}/../outside/opencode.jsonc`, "without traversal"],
    [join(alias, "opencode.jsonc"), "Symbolic links"],
    [hardConfig, "Hard-linked files"],
  ] as const) {
    expectRefusal(await agent.connect(scope, path, "--apply"), message);
  }
  for (const [path, message] of [
    [join(nested, "missing", "skills"), "Source-tree destinations"],
    [checkout, "Source-tree destinations"],
    [join(outside, "skills"), "selected scope root"],
    [`${directory}/../outside/skills`, "without traversal"],
    [join(alias, "skills"), "Symbolic links"],
    [directory, "dedicated directory"],
    [unowned, "Unowned skill conflicts"],
  ] as const) {
    expectRefusal(await agent.skills(scope, path, "--apply"), message);
  }
  expect((await readdir(directory, { recursive: true })).sort()).toEqual(before);
  expect(await readFile(checkoutConfig)).toEqual(Buffer.from(originalConfig));
  expect(await readFile(skill, "utf8")).toBe("user-owned content\n");
}

test("host binary refuses checkout targets and unsafe offline writes in both scopes", async () => {
  const artifact = await binaryFixture();
  try {
    await refuseActualCheckout(artifact);
    const home = join(artifact.root, "home");
    const project = join(artifact.root, "project");
    const outside = join(artifact.root, "outside");
    await Promise.all([home, project, outside].map((path) => mkdir(path)));
    const outsideConfig = join(outside, "opencode.jsonc");
    await writeFile(outsideConfig, originalConfig);
    const agent = offlineAgent(artifact.binary, home, project);
    await refuseUnsafeApplies(agent, "user", home, outside);
    await refuseUnsafeApplies(agent, "project", project, outside);
    expect(await readdir(outside)).toEqual(["opencode.jsonc"]);
    expect(await readFile(outsideConfig)).toEqual(Buffer.from(originalConfig));
  } finally {
    await rm(artifact.root, { recursive: true, force: true });
  }
}, 120_000);

async function assertQuestSubmitHelp(binary: string, fixture: OnboardingFixture): Promise<void> {
  const env = { ...fixture.env, NO_COLOR: "1" };
  for (const flag of ["--help", "-h"]) {
    const help = await commandOutput([binary, "quest", "submit", flag], fixture.root, env);
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/USAGE\s+arise quest submit\b[^\n]*--input/);
    expect(help.stdout).toMatch(/--input[^\n]*JSON file or - for stdin \(Required\)/);
    expect(help.stdout).not.toContain("<PROMPT>");
    expect(help.stdout).toContain("running local daemon with a route that accepts CLI requests");
    expect(help.stdout).toContain(stdinExample);
    expect(help.stdout).toContain(fileExample);
  }
  const help = await commandOutput([binary, "quest", "--help"], fixture.root, env);
  expect(help.code).toBe(0);
  expect(help.stdout).toMatch(/USAGE\s+arise quest\b[^\n]*<PROMPT>/);
}

async function submitExampleQuests(artifact: { binary: string; root: string }, fixture: OnboardingFixture): Promise<string[]> {
  const missing = await binaryCommand(artifact.binary, ["quest", "submit", "--json"], fixture.root, fixture.env);
  expect(missing.code).not.toBe(0);
  expect(missing.body).toMatchObject({ error: { message: expect.stringContaining("--input") } });

  const literal = await binaryCommand(artifact.binary, ["quest", "--json", "--", "submit"], fixture.root, fixture.env);
  expect(literal.code).toBe(0);
  expect(literal.body).toMatchObject({ data: { id: expect.stringMatching(/^[a-f0-9-]{36}$/) } });

  await writeFile(join(fixture.root, "request.json"), `${requestJson}\n`);
  const env = { ...fixture.env, PATH: `${artifact.root}:${fixture.env["PATH"]}` };
  const ids: string[] = [];
  for (const example of [stdinExample, fileExample]) {
    const result = await commandOutput(["/bin/sh", "-c", example], fixture.root, env);
    expect(result.code).toBe(0);
    const accepted: unknown = JSON.parse(result.stdout);
    if (
      typeof accepted !== "object" ||
      accepted === null ||
      !("data" in accepted) ||
      typeof accepted.data !== "object" ||
      accepted.data === null ||
      !("id" in accepted.data) ||
      typeof accepted.data.id !== "string"
    ) {
      throw new Error("Binary submission did not return an accepted quest ID");
    }
    expect(accepted.data.id).toMatch(/^[a-f0-9-]{36}$/);
    ids.push(accepted.data.id);
  }
  expect(new Set(ids).size).toBe(2);
  return ids;
}

async function completedQuest(client: Client, id: string): Promise<unknown> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await client.callTool({ name: "arise_quest_get", arguments: { id } }, undefined, { signal: AbortSignal.timeout(2000) });
    const content = result.structuredContent;
    const data = typeof content === "object" && content !== null && "data" in content ? content.data : undefined;
    if (typeof data === "object" && data !== null && "stage" in data && data.stage === "done") return data;
    await Bun.sleep(25);
  }
  throw new Error("Binary onboarding exceeded its quest completion deadline");
}

test("host binary embeds MCP and skills and completes onboarding without Bun or a source working directory", async () => {
  const artifact = await binaryFixture();
  const fixture = await startOnboarding([artifact.binary], {
    "config.yaml": `${onboardingConfig}routes:\n  - match: { source: cli }\n    pipeline: setup-smoke\n  - else: reject\n`,
  });
  let transport: StdioClientTransport | undefined;
  const client = new Client({ name: "binary-fixture", version: "1" });
  try {
    await ready(fixture);
    await assertQuestSubmitHelp(artifact.binary, fixture);
    expect((await cliStatus(fixture)).body).toEqual({ data: { ok: true, stop: false } });
    expect(Bun.which("bun", { PATH: fixture.env["PATH"] ?? "/usr/bin:/bin" })).toBeNull();
    const listed = await binaryCommand(artifact.binary, ["agent", "skills", "list", "--json"], fixture.root, fixture.env);
    expect(listed.code).toBe(0);
    expect(listed.body).toMatchObject({ data: { skills: expect.arrayContaining([expect.objectContaining({ name: "arise-setup" })]) } });
    expect(listed.stdout.split("\n").filter(Boolean)).toHaveLength(1);
    const connection = await binaryCommand(
      artifact.binary,
      ["agent", "connect", "--agent", "fixture-client", "--scope", "user", "--json"],
      fixture.root,
      fixture.env,
    );
    expect(connection.code).toBe(0);
    expect(JSON.stringify(connection.body)).toContain(artifact.binary);
    expect(JSON.stringify(connection.body)).not.toContain("api-token");
    transport = new StdioClientTransport({
      command: artifact.binary,
      args: ["mcp", "serve"],
      cwd: fixture.root,
      env: fixture.env,
      stderr: "ignore",
    });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain("arise_system_status");
    expect(tools.tools.map((tool) => tool.name)).toContain("arise_upgrade_apply");
    const identity = await binaryCommand(artifact.binary, ["upgrade", "version", "--json"], fixture.root, fixture.env);
    expect(identity.code).toBe(0);
    expect(identity.body).toMatchObject({
      data: { upgradeProtocolVersion: 1, installation: { kind: "unknown", canApply: false, reason: "outside-user-home" } },
    });
    const recovery = Bun.spawn([artifact.binary, "__arise-upgrade-recover"], {
      cwd: fixture.root,
      env: fixture.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    });
    const [recoveryCode, recoveryError] = await Promise.all([recovery.exited, new Response(recovery.stderr).text()]);
    expect(recoveryCode).not.toBe(0);
    expect(recoveryError).toContain("offline recovery requires one operation id and explicit ARISE_HOME");
    const result = await client.callTool({ name: "arise_system_status", arguments: {} });
    expect(result.structuredContent).toEqual({ data: { ok: true, stop: false } });
    const resumed = await client.callTool({ name: "arise_system_resume", arguments: {} });
    expect(resumed.isError).not.toBe(true);
    const token = (await Bun.file(join(fixture.ariseHome, "state/api-token")).text()).trim();
    const saved = await fetch(`http://127.0.0.1:${fixture.port}/api/pipelines/setup-smoke?scope=user`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ value: onboardingPipeline }),
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    });
    expect(saved.ok).toBe(true);
    for (const id of await submitExampleQuests(artifact, fixture)) {
      expect(await completedQuest(client, id)).toMatchObject({
        id,
        status: "done",
        costUsd: 0,
        sessions: [],
        facts: { "setup.verified": true, "setup.message": "Local deterministic smoke completed." },
      });
    }
    expect(listed.stderr).not.toContain(token);
    expect(JSON.stringify(result)).not.toContain(token);
  } finally {
    await client.close();
    await transport?.close();
    expect(await stopOnboarding(fixture)).toBe(true);
    await rm(artifact.root, { recursive: true, force: true });
  }
}, 60_000);
