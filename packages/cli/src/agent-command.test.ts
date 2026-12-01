import { expect, spyOn, test } from "bun:test";
import { runCommand } from "citty";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentCommand } from "./agent-command.js";
import { distributeAgentSkills, type AgentDistributionOptions } from "./agent-distribution.js";
import { runOutput } from "./output.js";

test("agent command handlers record JSON results and verification failure is nonzero", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise command ")));
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const priorCode = process.exitCode;
  const options: AgentDistributionOptions = {
    roots: { user: root, project: join(root, "project"), source: join(root, "source") },
    executable: join(root, "bin/arise"),
    authorize: async () => true,
    readSkills: async () => [{ name: "arise-setup", files: { "SKILL.md": "offline setup" } }],
  };
  try {
    const command = agentCommand(options);
    const selected = ["--agent", "opencode", "--scope", "user", "--dest", join(root, "skills")];
    await runCommand(command, { rawArgs: ["skills", "list", "--json"] });
    await runCommand(command, { rawArgs: ["connect", ...selected, "--dry-run", "--json"] });
    await runCommand(command, { rawArgs: ["skills", "install", ...selected, "--dry-run", "--json"] });
    expect(log.mock.calls).toHaveLength(3);
    await runCommand(command, { rawArgs: ["skills", "verify", ...selected, "--json"] });
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    const preview = await distributeAgentSkills(options, { agent: "opencode", scope: "user", dest: join(root, "skills") }, "install");
    if (!("approval" in preview)) throw new Error("Missing approval");
    await runCommand(command, { rawArgs: ["skills", "install", ...selected, "--apply", "--approval", preview.approval, "--json"] });
    await runCommand(command, { rawArgs: ["skills", "verify", ...selected, "--json"] });
    await runCommand(command, { rawArgs: ["skills", "remove", ...selected, "--dry-run", "--json"] });
    expect(process.exitCode).toBe(0);
    expect(log.mock.calls).toHaveLength(7);
  } finally {
    log.mockRestore();
    process.exitCode = priorCode ?? 0;
    await rm(root, { recursive: true, force: true });
  }
});

test("connect dispatch previews the exact verified adapter and JSON apply fails without trusted approval", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise connect command ")));
  const path = join(root, "opencode.jsonc");
  const content = '{\n  // fixture comment\n  "theme": "system"\n}\n';
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const priorCode = process.exitCode;
  try {
    await writeFile(path, content);
    const command = agentCommand({
      roots: { user: root, project: join(root, "project"), source: join(root, "source") },
      executable: join(root, "bin/arise"),
      apiUrl: "http://127.0.0.1:19000",
    });
    const selected = ["connect", "--agent", "opencode", "--scope", "user", "--config", path, "--client-version", "2.3.2"];
    await runOutput(true, () => runCommand(command, { rawArgs: [...selected, "--dry-run"] }));
    const line = log.mock.calls[0]?.[0];
    if (typeof line !== "string") throw new Error("Missing preview");
    const preview: unknown = JSON.parse(line);
    expect(preview).toMatchObject({ data: { changed: true, configPath: path } });
    if (typeof preview !== "object" || preview === null || !("data" in preview)) throw new Error("Missing result");
    const data = preview.data;
    if (typeof data !== "object" || data === null || !("approval" in data) || typeof data.approval !== "string")
      throw new Error("Missing hash");
    const approval = data.approval;
    await runOutput(true, () => runCommand(command, { rawArgs: [...selected, "--apply", "--approval", approval] }));
    expect(process.exitCode).toBe(1);
    expect(await readFile(path, "utf8")).toBe(content);
    expect(log.mock.calls[1]?.[0]).toContain("CONFIRMATION_REQUIRED");
    await expect(runCommand(command, { rawArgs: [...selected, "--agent", "other"] })).rejects.toThrow("--config requires");
    await expect(
      runCommand(command, { rawArgs: ["connect", "--agent", "opencode", "--scope", "user", "--client-version", "2.3.2"] }),
    ).rejects.toThrow("--config");
  } finally {
    log.mockRestore();
    process.exitCode = priorCode ?? 0;
    await rm(root, { recursive: true, force: true });
  }
});
