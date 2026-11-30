import { expect, test } from "bun:test";
import type { EntryView } from "./api";
import { setPath } from "./json";
import { enabledToolIds, legacyTools } from "./legacy-tools";
import { agentsConfig } from "./pages/registry-configs";

function tool(id: string, command: string, args: string[]): EntryView {
  return { id, value: { command, args } } as unknown as EntryView;
}

const agent = { runtimeOptions: { opencode: { tools: { lint: true, mustache: true, off: false, webfetch: true } } } };
const tools = [tool("lint", "bun", ["run", "lint"]), tool("mustache", "echo", ["{{text}}"]), tool("off", "x", [])];

test("lists enabled tool ids and maps tool files to shell patterns", () => {
  expect(enabledToolIds(agent)).toEqual(["lint", "mustache", "webfetch"]);
  expect(enabledToolIds({})).toEqual([]);
  expect(legacyTools(agent, tools)).toEqual([
    { id: "lint", pattern: "bun run lint *", placeholders: false },
    { id: "mustache", pattern: null, placeholders: true },
  ]);
});

test("the agent form edits permissions.shell as a nested list", () => {
  const spec = agentsConfig.fields?.find((field) => field.key === "permissions.shell");
  expect(spec?.kind).toBe("list");
  expect(setPath({ permissions: { workspace: "read" } }, "permissions.shell", ["git diff *"])).toEqual({
    permissions: { workspace: "read", shell: ["git diff *"] },
  });
  expect(agentsConfig.template.raw).toContain("shell: []");
});
