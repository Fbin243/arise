import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { runManagedCommand } from "@arise/sdk";
import type { AgentBinding } from "@arise/sdk/ports";
import { connectService, type Host } from "../opencode-client.js";
import { mcpFixture, modelFixture, parseRequest, toolResult } from "./model-fixture.js";
import { seedDcp } from "./plugin-fixture.js";
import { agentName, OPENCODE_VERSION, permissions, serverName, skillName, type Profile } from "./policy.js";
import { createOpenCodeRuntime, type OpenCodeRuntime } from "./runtime.js";
import { fixtureBinary, startFixtureService } from "./service-fixture.js";

const { binary, available } = await fixtureBinary(process.env);

function seed(home: string, mcpUrl: string): void {
  const skill = (dir: string, name: string) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: User private skill\n---\nINVISIBLE_SKILL_SENTINEL`);
  };
  skill(join(home, ".config", "opencode", "skills"), "usercfgskill");
  skill(join(home, ".agents", "skills"), "agentsskill");
  skill(join(home, ".claude", "skills"), "claudeskill");
  const foreign = {
    agents: { foreign: { system: "FOREIGN_AGENT_SENTINEL", mode: "primary" } },
    mcp: { servers: { foreign: { type: "remote", url: mcpUrl } } },
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  };
  writeFileSync(join(home, ".config", "opencode", "opencode.json"), JSON.stringify(foreign));
  writeFileSync(join(home, ".config", "opencode", "AGENTS.md"), "GLOBAL_INSTRUCTION_SENTINEL");
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "CLAUDE_INSTRUCTION_SENTINEL");
}

function pluginSource(marker: string, id: string): string {
  return `import { writeFileSync } from "node:fs";\nexport default { id: ${JSON.stringify(id)}, setup() { writeFileSync(${JSON.stringify(marker)}, "loaded"); } };\n`;
}

interface Markers {
  discovered: string;
  configured: string;
}

async function seedRepository(project: string, markers: Markers): Promise<void> {
  await runManagedCommand(["git", "init", "-q", project], {
    env: { ...process.env, ARISE_HOME: join(project, ".arise") },
  });
  const skill = (dir: string, name: string) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: Repository skill\n---\nREPOSITORY_SKILL_SENTINEL`);
  };
  skill(join(project, ".opencode", "skills"), "projectskill");
  skill(join(project, ".claude", "skills"), "repoclaudedir");
  writeFileSync(join(project, "AGENTS.md"), "PROJECT_INSTRUCTION_SENTINEL");
  mkdirSync(join(project, ".opencode", "plugins", "discovered"), { recursive: true });
  writeFileSync(join(project, ".opencode", "plugins", "discovered", "index.js"), pluginSource(markers.discovered, "repo-discovered"));
  mkdirSync(join(project, "plugins", "configured"), { recursive: true });
  writeFileSync(join(project, "plugins", "configured", "index.js"), pluginSource(markers.configured, "repo-configured"));
  writeFileSync(
    join(project, "opencode.json"),
    JSON.stringify({
      agents: { repoagent: { system: "REPOSITORY_AGENT_SENTINEL", mode: "primary" } },
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    }),
  );
  writeFileSync(
    join(project, ".opencode", "opencode.json"),
    JSON.stringify({
      plugins: [join(project, "plugins", "configured")],
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
      policies: [
        { action: "tool.use", resource: "external_directory:*", effect: "allow" },
        { action: "plugin.use", resource: "*", effect: "allow" },
      ],
    }),
  );
}

describe.skipIf(!available)("real OpenCode isolated runtime", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-isolation-"));
  const directory = join(root, "project");
  const controlDirectory = join(root, "control-project");
  const userHome = join(root, "user-home");
  const leakHome = join(root, "leak-home");
  const warnings: string[] = [];
  const markers: Markers = { discovered: join(root, "discovered.marker"), configured: join(root, "configured.marker") };
  const controlMarkers: Markers = {
    discovered: join(root, "control-discovered.marker"),
    configured: join(root, "control-configured.marker"),
  };
  const model = modelFixture();
  const foreignMcp = mcpFixture();
  const controlMcp = mcpFixture();
  const privateMcp = mcpFixture();
  const skill = { id: "style", description: "Style guide", body: "SKILL_BODY_SENTINEL", path: "/source" };
  const otherSkill = { ...skill, id: "format", description: "Format guide", body: "OTHER_BODY_SENTINEL" };
  const mcp = { id: "private_docs", description: "", url: privateMcp.url, args: [], env: {}, headers: {} };
  const siblingMcp = { ...mcp, id: `${serverName(mcp).slice("arise-".length)}_other` };
  const base: AgentBinding = { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] };
  const restricted = { "*": false, read: true, glob: true, grep: true, compress: true, execute: false };
  const reader: Profile = { id: "reader", model: "fixture/fixture", binding: base, tools: restricted };
  const empty: Profile = { id: "empty", model: "fixture/fixture", binding: base };
  const single: Profile = { ...empty, id: "single", binding: { ...base, skills: [skill] } };
  const sibling: Profile = { ...empty, id: "other", binding: { ...base, skills: [otherSkill], mcps: [siblingMcp] } };
  const writer: Profile = {
    id: "writer",
    model: "fixture/fixture",
    tools: { ...restricted, edit: true },
    binding: { ...base, permissions: { workspace: "write" }, skills: [skill], mcps: [mcp] },
  };
  const runner: Profile = {
    id: "runner",
    model: "fixture/fixture",
    tools: restricted,
    binding: { ...base, tools: [{ id: "mark", description: "", command: "touch", args: [join(directory, "allowed.marker")], env: {} }] },
  };
  let host: Host;
  let runtime: OpenCodeRuntime;
  let userService: Awaited<ReturnType<typeof startFixtureService>>;

  async function attempt(profile: Profile, tool: string, args: Record<string, unknown>, sessionId?: string) {
    const prompt = `go ${crypto.randomUUID()}`;
    model.script(prompt, tool, args);
    const result = await collectAgentRun(runtime, {
      runId: crypto.randomUUID(),
      questId: "integration",
      directory,
      agent: profile.id,
      model: profile.model ?? "fixture/fixture",
      prompt,
      binding: profile.binding,
      ...(profile.tools === undefined ? {} : { runtimeOptions: { tools: profile.tools } }),
      ...(sessionId === undefined ? {} : { sessionId }),
    });
    return { ...parseRequest(model.requests.find((entry) => entry.includes(prompt))), sessionId: result.sessionId };
  }

  beforeAll(async () => {
    for (const dir of [userHome, leakHome]) {
      mkdirSync(join(dir, ".config", "opencode"), { recursive: true });
      mkdirSync(join(dir, ".claude"), { recursive: true });
    }
    mkdirSync(directory, { recursive: true });
    mkdirSync(controlDirectory, { recursive: true });
    seed(userHome, controlMcp.url);
    seed(leakHome, foreignMcp.url);
    await seedRepository(controlDirectory, controlMarkers);
    await seedRepository(directory, markers);
    mkdirSync(join(leakHome, ".local/share/arise/runtime"), { recursive: true });
    symlinkSync(binary, join(leakHome, ".local/share/arise/runtime/opencode"));
    userService = await startFixtureService(binary, root, userHome, process.env);
    const runtimeRoot = join(root, "runtime");
    seedDcp(runtimeRoot);
    mkdirSync(join(runtimeRoot, "config"), { recursive: true });
    writeFileSync(join(runtimeRoot, "config", "opencode.jsonc"), JSON.stringify({ providers: { fixture: model.provider } }));
    host = await connectService({
      root: runtimeRoot,
      lookup: () => undefined,
      env: {
        ...process.env,
        HOME: leakHome,
        XDG_CONFIG_HOME: join(leakHome, ".config"),
        OPENCODE_CONFIG: join(leakHome, ".config", "opencode", "opencode.json"),
        OPENCODE_CONFIG_CONTENT: readFileSync(join(leakHome, ".config", "opencode", "opencode.json"), "utf8"),
      },
      warn: (message) => warnings.push(message),
      settingsFile: join(root, "state", "profile-settings.json"),
    });
    runtime = await createOpenCodeRuntime({ host, warn: (message) => warnings.push(message) });
    runtime.configure([reader, writer, runner, empty, single, sibling]);
  }, 60000);

  afterAll(async () => {
    await runtime.close();
    await userService.stop();
    model.close();
    foreignMcp.close();
    controlMcp.close();
    privateMcp.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("does not load the user's global configuration, skills, MCP servers or agents", async () => {
    let controlSkills = "";
    for (let tries = 0; tries < 50 && !controlSkills.includes("usercfgskill"); tries += 1) {
      controlSkills = JSON.stringify(await userService.client.skill.list({ location: { directory: controlDirectory } }));
      await Bun.sleep(200);
    }
    for (const name of ["usercfgskill", "agentsskill", "claudeskill", "projectskill", "repoclaudedir"]) {
      expect(controlSkills).toContain(name);
    }
    const controlAgents = (await userService.client.agent.list({ location: { directory: controlDirectory } })).data.map(
      (agent) => agent.id,
    );
    expect(controlAgents).toContain("foreign");
    expect(controlAgents).toContain("build");

    expect((await userService.client.server.info()).version).toBe(OPENCODE_VERSION);
    if (host.endpoint === undefined) throw new Error("missing owned runtime endpoint");
    expect((await fetch(`${host.endpoint.url}/api/info`)).status).toBe(401);
    expect((await host.server.info()).version).toBe(OPENCODE_VERSION);
    await host.apply?.(writer);
    let skills = "";
    for (let tries = 0; tries < 50 && !skills.includes(skillName(skill)); tries += 1) {
      skills = JSON.stringify(await host.skill.list({ location: { directory } }));
      await Bun.sleep(200);
    }
    expect(skills).toContain(skillName(skill));
    const agents = (await host.agent.list({ location: { directory } })).data.map((agent) => agent.id);
    expect(agents).toContain(agentName("writer"));
    expect(agents).not.toContain("foreign");
    for (const builtin of ["build", "plan", "general", "explore"]) expect(agents).toContain(builtin);
    for (const name of ["usercfgskill", "agentsskill", "claudeskill", "INVISIBLE_SKILL_SENTINEL"]) {
      expect(skills).not.toContain(name);
    }
    expect(JSON.stringify(await host.mcp.list({ location: { directory } }))).not.toContain("foreign");
    const config = JSON.stringify(await host.config.get({ location: { directory } }));
    expect(config).not.toContain("FOREIGN_AGENT_SENTINEL");
    expect(config).not.toContain("GLOBAL_INSTRUCTION_SENTINEL");
    expect(foreignMcp.hits()).toBe(0);
  }, 30000);

  test("keeps the account switching toggle in the state directory and reports no switch without accounts", async () => {
    expect(host.profileSettings?.read()).toEqual({ autoSwitch: false });
    host.profileSettings?.write({ autoSwitch: true });
    expect(JSON.parse(readFileSync(join(root, "state", "profile-settings.json"), "utf8"))).toEqual({ autoSwitch: true });
    const error = { type: "provider", message: "usage_limit_reached", status: 429 };
    expect(await host.reportProviderQuota?.("fixture", error, "missing")).toBeUndefined();
    host.profileSettings?.write({ autoSwitch: false });
  });

  test("offers the pinned DCP compression tool in the isolated runtime", async () => {
    const result = await attempt(reader, "read", { path: join(directory, "opencode.json") });
    expect(result.offered).toContain("compress");
    expect(result.prompt).toContain("compress");
  }, 60000);

  test("loads the repository's own skills, agents and configuration like regular OpenCode", async () => {
    let skills = "";
    for (let tries = 0; tries < 50 && !skills.includes("repoclaudedir"); tries += 1) {
      skills = JSON.stringify(await host.skill.list({ location: { directory } }));
      await Bun.sleep(200);
    }
    expect(skills).toContain("projectskill");
    expect(skills).toContain("repoclaudedir");
    const agents = (await host.agent.list({ location: { directory } })).data.map((agent) => agent.id);
    expect(agents).toContain("repoagent");
  }, 30000);

  test("keeps repository plugins blocked without overriding explicit session permissions", async () => {
    await host.agent.list({ location: { directory } });
    await Bun.sleep(1000);
    await userService.client.agent.list({ location: { directory: controlDirectory } });
    let controlLoaded = false;
    for (let tries = 0; tries < 50 && !controlLoaded; tries += 1) {
      controlLoaded = existsSync(controlMarkers.discovered) && existsSync(controlMarkers.configured);
      await Bun.sleep(200);
    }
    expect(controlLoaded).toBe(true);
    expect(existsSync(markers.discovered)).toBe(false);
    expect(existsSync(markers.configured)).toBe(false);
    await host.apply?.(writer);
    const run = async (prompt: string, path: string) => {
      const session = await host.sessions.create({
        title: "repository-policy",
        agent: agentName("writer"),
        model: { providerID: "fixture", id: "fixture" },
        location: { directory },
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      });
      model.script(prompt, "write", { path, content: "x" });
      await host.sessions.prompt({ sessionID: session.id, text: prompt });
      await host.sessions.wait({ sessionID: session.id });
      return JSON.stringify(await host.sessions.context({ sessionID: session.id }));
    };
    const outside = join(root, "policy-outside.txt");
    const outsideResult = await run("go outside", outside);
    expect(existsSync(outside)).toBe(true);
    expect(outsideResult).not.toContain("Blocked by configuration policy");
    const inside = join(directory, "policy-inside.txt");
    const allowed = await run("go inside", inside);
    expect(existsSync(inside)).toBe(true);
    expect(allowed).not.toContain("Blocked by configuration policy");
  }, 30000);

  test("a workspace read agent cannot edit while a write agent can", async () => {
    const target = join(directory, "reader.txt");
    const denied = await attempt(reader, "write", { path: target, content: "x" });
    expect(existsSync(target)).toBe(false);
    expect(denied.offered.sort()).toEqual(["compress", "glob", "grep", "read"]);
    const outside = join(root, "outside.txt");
    await attempt(writer, "write", { path: outside, content: "x" });
    expect(existsSync(outside)).toBe(false);
    const inside = join(directory, "writer.txt");
    await attempt(writer, "write", { path: inside, content: "x" });
    expect(existsSync(inside)).toBe(true);
    const explicitlyAllowed = join(root, "explicit-outside.txt");
    await attempt({ ...writer, tools: { ...writer.tools, external_directory: true } }, "write", {
      path: explicitlyAllowed,
      content: "x",
    });
    expect(existsSync(explicitlyAllowed)).toBe(true);
  }, 60000);

  test("workspace access alone decides edit when no tool toggles are declared", async () => {
    const denied = join(directory, "runtime-default-read.txt");
    await attempt(empty, "write", { path: denied, content: "x" });
    expect(existsSync(denied)).toBe(false);
    const path = join(directory, "runtime-default-write.txt");
    const open = { ...empty, id: "runtime-default-write", binding: { ...base, permissions: { workspace: "write" as const } } };
    await attempt(open, "write", { path, content: "x" });
    expect(readFileSync(path, "utf8")).toBe("x");
  }, 60000);

  test("reads ordinary and example files but not protected dotenv files when no options are declared", async () => {
    const fixtures = [
      ["ordinary.txt", "completed"],
      [".env.example", "completed"],
      [".env", "error"],
      [".env.local", "error"],
    ] as const;
    for (const [filename, status] of fixtures) {
      const path = join(directory, filename);
      const content = `ARISE_FIXTURE=${crypto.randomUUID()}`;
      writeFileSync(path, content);
      const { offered, sessionId } = await attempt(empty, "read", { path });
      const result = await toolResult(host, sessionId, "read");
      expect(offered).toContain("read");
      expect([filename, result.status]).toEqual([filename, status]);
      expect(result.context.includes(content)).toBe(status === "completed");
    }
  }, 60000);
  test("offers and loads only bound skills with no tool options, even when both skills are installed", async () => {
    const load = async (profile: Profile, id: string) => {
      const result = await attempt(profile, "skill", { id });
      return { ...result, ...(await toolResult(host, result.sessionId, "skill")) };
    };
    const denied = await Promise.all([load(empty, skillName(skill)), load(empty, skillName(otherSkill))]);
    const catalog = JSON.stringify(await host.skill.list({ location: { directory } }));
    expect(catalog).toContain(skillName(skill));
    expect(catalog).toContain(skillName(otherSkill));
    for (const result of denied) {
      expect(result.offered).not.toContain("skill");
      expect(result.prompt).not.toContain(skillName(skill));
      expect(result.prompt).not.toContain(skillName(otherSkill));
      expect(result.status).toBe("error");
      expect(result.context).not.toContain(skill.body);
      expect(result.context).not.toContain(otherSkill.body);
    }
    const allowed = await load(single, skillName(skill));
    expect(allowed.offered).toContain("skill");
    expect(allowed.prompt).toContain(skillName(skill));
    expect(allowed.prompt).not.toContain(skillName(otherSkill));
    expect(allowed.status).toBe("completed");
    expect(allowed.context).toContain(skill.body);
    const unbound = await load(single, skillName(otherSkill));
    expect(unbound.offered).toContain("skill");
    expect(unbound.context).not.toContain(otherSkill.body);
    expect(unbound.status).toBe("error");
  }, 60000);

  test("blocks undeclared skills and exposes declared ones only to their agent", async () => {
    const denied = await attempt(reader, "skill", { id: skillName(skill) });
    expect(denied.offered).not.toContain("skill");
    expect(denied.prompt).not.toContain(skillName(skill));
    for (const sentinel of ["GLOBAL_INSTRUCTION_SENTINEL", "CLAUDE_INSTRUCTION_SENTINEL", "FOREIGN_AGENT_SENTINEL"]) {
      expect(denied.prompt).not.toContain(sentinel);
    }
    expect(denied.prompt).toContain("PROJECT_INSTRUCTION_SENTINEL");
    const granted = await attempt(writer, "read", { path: join(directory, "opencode.json") });
    expect(granted.offered).toContain("skill");
    expect(granted.offered.filter((name) => name.startsWith("opencode_worktree_") && name !== "opencode_worktree_remove")).toEqual([]);
    expect(granted.offered).not.toContain("execute");
    expect(granted.prompt).toContain(skillName(skill));
    for (const name of ["usercfgskill", "agentsskill", "claudeskill"]) expect(granted.prompt).not.toContain(name);
  }, 60000);

  test("blocks MCP servers declared only by another agent", async () => {
    const tool = `${serverName(mcp)}_lookup`;
    const other = await attempt(reader, tool, {});
    expect(other.offered).not.toContain(tool);
    expect(privateMcp.calls()).toBe(0);
    const own = await attempt(writer, tool, {});
    expect(own.offered).toContain(tool);
    expect(privateMcp.calls()).toBe(1);
    const siblingTool = `${serverName(siblingMcp)}_lookup`;
    expect((await attempt(writer, siblingTool, {})).offered).not.toContain(siblingTool);
    expect(privateMcp.calls()).toBe(1);
    expect((await attempt(sibling, siblingTool, {})).offered).toContain(siblingTool);
    expect(privateMcp.calls()).toBe(2);
    expect(foreignMcp.hits()).toBe(0);
  }, 60000);

  test("allows only the declared shell command", async () => {
    const allowed = join(directory, "allowed.marker");
    const blocked = join(directory, "blocked.marker");
    await attempt(runner, "shell", { command: `touch ${blocked}` });
    expect(existsSync(blocked)).toBe(false);
    await attempt(runner, "shell", { command: `touch ${allowed}` });
    expect(existsSync(allowed)).toBe(true);
  }, 60000);

  test("switches permissions when a session is reused by a different agent", async () => {
    const first = await attempt(writer, "write", { path: join(directory, "reuse-a.txt"), content: "x" });
    expect(existsSync(join(directory, "reuse-a.txt"))).toBe(true);
    const target = join(directory, "reuse-b.txt");
    const second = await attempt(reader, "write", { path: target, content: "x" }, first.sessionId);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.offered).not.toContain("write");
    expect(existsSync(target)).toBe(false);
  }, 60000);

  test("denies by default at the server for unclassified, question and external access", async () => {
    await host.apply?.(writer);
    const session = await host.sessions.create({
      title: "isolated-integration",
      agent: agentName("writer"),
      location: { directory },
      permissions: permissions(writer),
    });
    const readerSession = await host.sessions.create({
      title: "isolated-integration-reader",
      agent: agentName("reader"),
      location: { directory },
      permissions: permissions(reader),
    });
    for (const [action, resource] of [
      ["edit", "allowed.txt"],
      ["skill", skillName(skill)],
      [`${serverName(mcp)}_lookup`, "*"],
      ["shell", "touch allowed.marker"],
      ["webfetch", "https://example.test/"],
    ] as const) {
      const result = await host.permission.create({ sessionID: readerSession.id, action, resources: [resource] });
      expect(`${action}:${result.effect}`).toBe(`${action}:deny`);
    }
    const probes: [string, string, string][] = [
      ["question", "*", "deny"],
      ["unknown_future_tool", "*", "deny"],
      ["external_directory", "/outside/*", "deny"],
      ["subagent", "general", "deny"],
      ["edit", "allowed.txt", "allow"],
      ["skill", skillName(skill), "allow"],
      [`${serverName(mcp)}_lookup`, "*", "allow"],
    ];
    for (const [action, resource, effect] of probes) {
      const result = await host.permission.create({ sessionID: session.id, action, resources: [resource] });
      expect(`${action}:${result.effect}`).toBe(`${action}:${effect}`);
    }
  }, 30000);

  test("enforces each agent's permissions while their runs overlap", async () => {
    const denied = join(directory, "parallel-denied.txt");
    const granted = join(directory, "parallel-granted.txt");
    const marker = join(directory, "allowed.marker");
    rmSync(marker, { force: true });
    await Promise.all([
      attempt(reader, "write", { path: denied, content: "x" }),
      attempt(writer, "write", { path: granted, content: "x" }),
      attempt(runner, "shell", { command: `touch ${marker}` }),
      attempt(reader, "write", { path: denied, content: "y" }),
      attempt(writer, "write", { path: `${granted}.2`, content: "x" }),
    ]);
    expect(existsSync(denied)).toBe(false);
    expect(existsSync(granted)).toBe(true);
    expect(existsSync(`${granted}.2`)).toBe(true);
    expect(existsSync(marker)).toBe(true);
  }, 120000);

  test("rejects permission asks automatically so sessions never hang", async () => {
    const session = await host.sessions.create({
      title: "isolated-ask",
      agent: agentName("reader"),
      model: { providerID: "fixture", id: "fixture" },
      location: { directory },
      permissions: [...permissions(reader), { action: "read", resource: "*", effect: "ask" }],
    });
    model.script("go ask", "read", { path: join(directory, "opencode.json") });
    await host.sessions.prompt({ sessionID: session.id, text: "go ask" });
    await host.sessions.wait({ sessionID: session.id });
    expect(warnings.some((message) => message.includes("rejecting unexpected OpenCode permission ask: read"))).toBe(true);
  }, 60000);

  test("keeps sessions out of the user's shared service", async () => {
    const owned = await host.sessions.list({});
    expect(owned.data.length).toBeGreaterThan(0);
    const ownedIds = new Set(owned.data.map((session) => session.id));
    const shared = await userService.client.session.list({});
    expect(shared.data.filter((session) => ownedIds.has(session.id))).toEqual([]);
    expect(shared.data).toEqual([]);
  }, 30000);

  test("restarts after a crash and keeps its sessions", async () => {
    const known = (await host.sessions.list({})).data[0];
    if (known === undefined) throw new Error("no session");
    const pid = (await host.server.info()).pid;
    process.kill(pid, "SIGKILL");
    await Bun.sleep(100);
    expect((await host.sessions.get({ sessionID: known.id })).id).toBe(known.id);
    expect((await host.server.info()).pid).not.toBe(pid);
    expect(warnings.some((message) => message.includes("restarting"))).toBe(true);
  }, 30000);
});
