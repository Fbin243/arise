import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkAgentDocuments } from "./agent-docs.js";

const roots: string[] = [];
const fixtureCommand = {
  subCommands: async () => ({
    version: {},
    agent: {
      subCommands: {
        connect: { args: { agent: { type: "string" }, scope: { type: "string" } } },
      },
    },
    route: {
      subCommands: {
        test: {
          args: {
            text: { type: "positional" },
            source: { type: "string", alias: "s" },
            enabled: { type: "boolean" },
          },
        },
      },
    },
  }),
};
const options = { command: fixtureCommand, mcpNames: new Set(["arise_registry_get", "arise_registry_save"]) };
const header = "---\nname: arise-demo\ndescription: Inspect an isolated fixture.\n---\n";

async function put(root: string, file: string, content: string): Promise<void> {
  const path = join(root, file);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function fixture(markdown: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "arise agent docs "));
  roots.push(root);
  await put(root, "docs/agent-setup.md", "# Setup\n");
  await put(root, "defaults/agent-skills/arise-demo/SKILL.md", `${header}${markdown}`);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

test("current setup and shipped skills match the real CLI and MCP registration names", async () => {
  const root = new URL("..", import.meta.url).pathname;
  expect(await checkAgentDocuments(root)).toEqual([]);
});

test("flags use lazy CLI definitions, aliases, global output, quoted prompts and shell boundaries", async () => {
  const root = await fixture(
    [
      '`arise route test "<text>" --source <cli|chat> --json | jq .`',
      '`arise route test "--not-a-flag" -s cli --no-enabled`',
      "`arise route test <text> --enabled=true -- --literal`",
      "`arise --help`",
      "`arise agent connect --agent <client> --scope <user|project>`",
      "```bash",
      "arise route test '<text>' --invented value",
      "```",
    ].join("\n"),
  );
  const problems = await checkAgentDocuments(root, options);
  expect(problems).toHaveLength(1);
  expect(problems[0]?.message).toBe('unknown flag "--invented"');
});

test("unknown CLI names and exact expanded MCP shorthand fail", async () => {
  const root = await fixture("`arise agent fictional`\n`arise_registry_get/save`\n`arise_registry_get/fictional`\n");
  const problems = await checkAgentDocuments(root, options);
  expect(problems).toHaveLength(2);
  expect(problems.map((problem) => problem.command)).toEqual(["arise agent fictional", "arise_registry_fictional"]);
});

test("a quoted pipe is prompt data and cannot hide an invented trailing flag", async () => {
  const root = await fixture('`arise route test "a | b" --fictional`\n`arise agent connect --scope <user | project>`');
  const problems = await checkAgentDocuments(root, options);
  expect(problems).toHaveLength(1);
  expect(problems[0]?.message).toBe('unknown flag "--fictional"');
});

test("local links resolve reference links, duplicate headings, explicit anchors and escaped paths", async () => {
  const root = await fixture(
    [
      "[reference](references/read%20me.md#hello-world-1)",
      "[explicit][details]",
      "[details]: references/read%20me.md#named",
      "[external](https://example.invalid/no-network)",
      "[mail](mailto:example@example.invalid)",
      "```markdown",
      "[not a link](missing.md)",
      "```",
    ].join("\n"),
  );
  await put(root, "defaults/agent-skills/arise-demo/references/read me.md", '# Hello world\n# Hello world\n<a id="named"></a>\n');
  expect(await checkAgentDocuments(root, options)).toEqual([]);
});

test("broken links, fragments, reference definitions and bundle escapes fail", async () => {
  const root = await fixture(
    [
      "[missing](references/missing.md)",
      "[anchor](references/real.md#missing)",
      "[escape](../../../docs/agent-setup.md)",
      "[reference][undefined]",
      "[directory](references)",
      "[bad encoding](references/%ZZ.md)",
    ].join("\n"),
  );
  await put(root, "defaults/agent-skills/arise-demo/references/real.md", "# Existing\n");
  const problems = await checkAgentDocuments(root, options);
  expect(problems).toHaveLength(6);
  expect(problems.some((problem) => problem.message.startsWith("missing local anchor"))).toBe(true);
  expect(problems.some((problem) => problem.message.includes("escapes"))).toBe(true);
});

test("bundle symlinks cannot turn offline references into out-of-skill reads", async () => {
  const root = await fixture("[escape](linked.md)\n");
  await symlink(join(root, "docs/agent-setup.md"), join(root, "defaults/agent-skills/arise-demo/linked.md"));
  expect((await checkAgentDocuments(root, options)).some((problem) => problem.message.includes("symlink"))).toBe(true);
});

test("skill frontmatter requires the directory name and nonempty description", async () => {
  const root = await fixture("# Demo\n");
  await put(root, "defaults/agent-skills/arise-demo/SKILL.md", "---\nname: other\ndescription: ''\n---\n# Demo\n");
  expect(await checkAgentDocuments(root, options)).toHaveLength(2);
  await put(root, "defaults/agent-skills/arise-demo/SKILL.md", "# No frontmatter\n");
  expect((await checkAgentDocuments(root, options))[0]?.message).toBe("missing YAML frontmatter");
  await put(root, "defaults/agent-skills/arise-demo/SKILL.md", "---\nname: [\n---\n");
  expect((await checkAgentDocuments(root, options))[0]?.message).toContain("invalid YAML");
});

test("MCP names come only from registration labels, not unrelated source mentions", async () => {
  const root = await fixture("`arise_registry_get` and `arise_fictional`");
  await put(
    root,
    "packages/mcp/src/demo-tools.ts",
    'register(ctx, { name: "arise_registry_get" });\nconst unrelated = "arise_fictional";\n',
  );
  const problems = await checkAgentDocuments(root, { command: fixtureCommand });
  expect(problems.map((problem) => problem.command)).toEqual(["arise_fictional"]);
});

test("MCP alias arrays and templated registration labels are resolved from source", async () => {
  const root = await fixture("`arise_registry_get/save` and `arise_pack_verify`");
  await put(
    root,
    "packages/mcp/src/demo-tools.ts",
    [
      'for (const name of ["arise_registry_get", "arise_registry_save"]) {',
      "register(ctx, { name, shape: {} });",
      "}",
      'for (const kind of ["verify"] as const) {',
      `register(ctx, { name: \`arise_pack_\${kind}\`, shape: {} });`,
      "}",
    ].join("\n"),
  );
  expect(await checkAgentDocuments(root, { command: fixtureCommand })).toEqual([]);
});

test("missing setup and missing skill entrypoints are reported", async () => {
  const root = await fixture("");
  await rm(join(root, "docs/agent-setup.md"));
  await rm(join(root, "defaults/agent-skills/arise-demo/SKILL.md"));
  await put(root, "defaults/agent-skills/arise-demo/references/notes.md", "# Notes\n");
  expect(await checkAgentDocuments(root, options)).toHaveLength(2);
});
