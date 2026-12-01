import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const roots: string[] = [];
const commandPath = fileURLToPath(new URL("../packages/cli/src/agent-command.ts", import.meta.url));
const outputPath = fileURLToPath(new URL("../packages/cli/src/output.ts", import.meta.url));
const cittyPath = Bun.resolveSync("citty", dirname(commandPath));

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise cli agent ")));
  roots.push(root);
  const home = join(root, "home");
  const project = join(root, "project");
  const source = join(root, "source");
  await Promise.all([home, project, source].map((path) => mkdir(path)));
  const runner = join(root, "runner.ts");
  const options = {
    roots: { user: home, project, source },
    executable: join(root, "bin with spaces/arise"),
    ariseHome: join(home, ".arise"),
  };
  await writeFile(
    runner,
    [
      `import {agentCommand} from ${JSON.stringify(pathToFileURL(commandPath).href)};`,
      `import {runOutput} from ${JSON.stringify(pathToFileURL(outputPath).href)};`,
      `import {runCommand} from ${JSON.stringify(pathToFileURL(cittyPath).href)};`,
      `const options=${JSON.stringify(options)};`,
      'options.readSkills=async()=>[{name:"arise-setup",files:{"SKILL.md":"offline skill","references/offline.md":"reference"}}];',
      "options.authorize=async()=>true;",
      "await runOutput(true,()=>runCommand(agentCommand(options),{rawArgs:process.argv.slice(2)}));",
    ].join("\n"),
  );
  return { root, home, project, runner, dest: join(home, "manual skills") };
}

async function run(input: Awaited<ReturnType<typeof fixture>>, args: string[]) {
  const child = Bun.spawn([process.execPath, input.runner, ...args], {
    cwd: input.project,
    env: { HOME: input.home, XDG_CONFIG_HOME: join(input.home, "xdg"), ARISE_HOME: join(input.home, ".arise"), ARISE_TUNNEL: "none" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const body: unknown = JSON.parse(stdout);
  return { body, stdout, stderr, code };
}

test("spawned offline CLI emits one JSON document and installs only after content-bound approval", async () => {
  const input = await fixture();
  const args = ["skills", "install", "--agent", "opencode", "--scope", "user", "--dest", input.dest, "--json"];
  const preview = await run(input, args);
  expect(preview.code).toBe(0);
  expect(preview.body).toMatchObject({ data: { applied: false, manualExport: true } });
  expect(preview.stdout.trim().split("\n")).toHaveLength(1);
  const parsed: unknown = JSON.parse(preview.stdout);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("data" in parsed) ||
    typeof parsed.data !== "object" ||
    parsed.data === null ||
    !("approval" in parsed.data) ||
    typeof parsed.data.approval !== "string"
  )
    throw new Error("No approval");
  const applied = await run(input, [...args, "--apply", "--approval", parsed.data.approval]);
  expect(applied.body).toMatchObject({ data: { applied: true } });
  expect(applied.stderr).toBe("");
  const verified = await run(input, ["skills", "verify", "--agent", "opencode", "--scope", "user", "--dest", input.dest, "--json"]);
  expect(verified.body).toMatchObject({ data: { ok: true } });
  const denied = await run(input, [...args, "--apply"]);
  expect(denied.code).toBe(1);
  expect(denied.body).toMatchObject({ error: { code: "CLI_ERROR" } });
  expect(await Bun.file(join(input.home, ".config/opencode/opencode.json")).exists()).toBe(false);
});

test("list and manual connect work without daemon, client discovery, actual user configs or providers", async () => {
  const input = await fixture();
  const list = await run(input, ["skills", "list", "--json"]);
  expect(list.body).toMatchObject({ data: { skills: [{ name: "arise-setup", files: ["SKILL.md", "references/offline.md"] }] } });
  const connect = await run(input, ["connect", "--agent", "unknown-client", "--scope", "project", "--dry-run", "--json"]);
  expect(connect.body).toMatchObject({
    data: { manual: true, supportedAdapter: false, command: [join(input.root, "bin with spaces/arise"), "mcp", "serve"] },
  });
  expect(connect.stderr).toBe("");
  const refused = await run(input, ["connect", "--agent", "opencode", "--scope", "user", "--apply", "--json"]);
  expect(refused.code).toBe(1);
  expect(await Bun.file(join(input.home, ".arise/state/api-token")).exists()).toBe(false);
});
