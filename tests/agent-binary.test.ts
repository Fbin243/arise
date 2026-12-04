import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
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
  const child = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, code };
}

async function binaryCommand(binary: string, args: string[], cwd: string, env: Record<string, string>) {
  const { stdout, stderr, code } = await commandOutput([binary, ...args], cwd, env);
  const body: unknown = JSON.parse(stdout);
  return { body, stdout, stderr, code };
}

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
