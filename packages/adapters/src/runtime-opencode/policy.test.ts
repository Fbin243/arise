import { expect, test } from "bun:test";
import { agentName, OPENCODE_VERSION, permissions, serverName, skillName, TOOL_CLASSES, toolObserver } from "./policy.js";
import { profile } from "./test-profile.js";

test("classifies the pinned V2 documented tools and utilities", () => {
  const documented = [
    "read",
    "glob",
    "grep",
    "edit",
    "write",
    "patch",
    "shell",
    "webfetch",
    "websearch",
    "generate_image",
    "question",
    "skill",
    "subagent",
    "execute",
    "browser",
    "todowrite",
    "opencode_session_rename",
    "opencode_session_move",
    "opencode_worktree_create",
    "opencode_worktree_list",
    "opencode_worktree_remove",
    "opencode_list_mcp_resources",
    "opencode_read_mcp_resource",
  ];
  expect(OPENCODE_VERSION).toBe("2.3.0");
  expect(documented.filter((name) => TOOL_CLASSES[name] === undefined)).toEqual([]);
  expect(agentName("reader")).toBe("arise-reader");
});

test("leaves undeclared permissions to the runtime", () => {
  expect(permissions(profile)).toEqual([{ action: "edit", resource: "*", effect: "deny" }]);
});

test("derives edit access from workspace permission so read never grants edit", () => {
  const read = permissions({ ...profile, binding: { ...profile.binding, permissions: { workspace: "read" } } });
  const write = permissions({ ...profile, binding: { ...profile.binding, permissions: { workspace: "write" } } });
  expect(read).toContainEqual({ action: "edit", resource: "*", effect: "deny" });
  expect(read).not.toContainEqual({ action: "edit", resource: "*", effect: "allow" });
  expect(write).toContainEqual({ action: "edit", resource: "*", effect: "allow" });
  expect(write).not.toContainEqual({ action: "edit", resource: "*", effect: "deny" });
});

test("an explicit edit toggle still overrides the workspace default", () => {
  const rules = permissions({ ...profile, tools: { edit: true } });
  expect(rules.slice(-2)).toEqual([
    { action: "edit", resource: "*", effect: "deny" },
    { action: "edit", resource: "*", effect: "allow" },
  ]);
});

test("maps edits, exact command prefixes, skills, web opt-ins and scoped MCP tools/resources", () => {
  const skill = { id: "style", description: "", body: "Follow style", path: "/source" };
  const mcp = { id: "docs", description: "", url: "https://example.test/mcp", args: [], env: {}, headers: {} };
  const rules = permissions({
    ...profile,
    binding: {
      ...profile.binding,
      permissions: { workspace: "write" },
      skills: [skill],
      tools: [{ id: "test", description: "", command: "bun", args: ["test"], env: {} }],
      mcps: [mcp],
    },
    tools: { edit: true, webfetch: true, websearch: true, shell: false, external_directory: false },
  });
  expect(rules).toContainEqual({ action: "edit", resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "shell", resource: "bun test *", effect: "allow" });
  expect(rules).not.toContainEqual({ action: "shell", resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "skill", resource: skillName(skill), effect: "allow" });
  expect(rules).toContainEqual({ action: `${serverName(mcp)}_*`, resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "opencode_read_mcp_resource", resource: `${serverName(mcp)}:*`, effect: "allow" });
  expect(rules).toContainEqual({ action: "webfetch", resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "websearch", resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "external_directory", resource: "*", effect: "deny" });
  expect(skillName({ ...skill, body: "other" })).not.toBe(skillName(skill));
  expect(serverName({ ...mcp, headers: { token: "different" } })).not.toBe(serverName(mcp));
});

test("opts into unrestricted shell for one profile without changing other restrictions", () => {
  const granted = permissions({ ...profile, tools: { shell: true } });
  expect(granted).toContainEqual({ action: "shell", resource: "*", effect: "allow" });
  expect(granted).toEqual([
    { action: "edit", resource: "*", effect: "deny" },
    { action: "shell", resource: "*", effect: "allow" },
  ]);
  expect(permissions(profile)).not.toContainEqual({ action: "shell", resource: "*", effect: "allow" });
  expect(permissions({ ...profile, tools: { shell: false } })).not.toContainEqual({
    action: "shell",
    resource: "*",
    effect: "allow",
  });
});

test("applies arbitrary agent permission overrides last, including disabled baseline tools", () => {
  const rules = permissions({
    ...profile,
    tools: { external_directory: true, subagent: true, execute: true, question: true, read: false, custom_tool: true },
  });
  expect(rules.slice(-6)).toEqual([
    { action: "external_directory", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
    { action: "execute", resource: "*", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "read", resource: "*", effect: "deny" },
    { action: "custom_tool", resource: "*", effect: "allow" },
  ]);
  expect(permissions(profile)).toEqual([{ action: "edit", resource: "*", effect: "deny" }]);
});

test("supports explicit deny defaults before declared capabilities and individual overrides", () => {
  const rules = permissions({ ...profile, tools: { "*": false, read: true, edit: false } });
  expect(rules).toEqual([
    { action: "*", resource: "*", effect: "deny" },
    { action: "edit", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "edit", resource: "*", effect: "deny" },
  ]);
});

test("warns once for unknown names without treating configured MCP tools as unknown", () => {
  const warnings: string[] = [];
  const observe = toolObserver(
    (message) => warnings.push(message),
    () => ["arise-docs-hash"],
  );
  for (const name of ["read", "arise-docs-hash_lookup", "new_tool", "new_tool", "plugin_tool"]) observe(name);
  expect(warnings).toHaveLength(2);
  expect(warnings[0]).toContain("new_tool");
});

test("emits tool args verbatim so a placeholder never matches a real command", () => {
  const rules = permissions({
    ...profile,
    binding: { ...profile.binding, tools: [{ id: "echo", description: "", command: "echo", args: ["{{text}}"], env: {} }] },
  });
  expect(rules).toContainEqual({ action: "shell", resource: "echo {{text}} *", effect: "allow" });
  expect(rules.some((rule) => rule.resource === "echo hello *")).toBe(false);
});

test("emits one allow rule per permissions.shell pattern without a wildcard rule", () => {
  const withShell = (shell: string[]) => ({
    ...profile,
    binding: { ...profile.binding, permissions: { workspace: "read" as const, shell } },
  });
  const rules = permissions(withShell(["bun run lint *", "git diff *", "git diff *"]));
  expect(rules.filter((rule) => rule.action === "shell")).toEqual([
    { action: "shell", resource: "bun run lint *", effect: "allow" },
    { action: "shell", resource: "git diff *", effect: "allow" },
  ]);
  expect(permissions(withShell([])).some((rule) => rule.action === "shell")).toBe(false);
  const denied = permissions({ ...withShell(["git *"]), tools: { shell: false } });
  expect(denied.at(-1)).toEqual({ action: "shell", resource: "*", effect: "deny" });
  const tool = { id: "t", description: "", command: "bun", args: ["test"], env: {} };
  const both = permissions({ ...withShell(["git *"]), binding: { ...withShell(["git *"]).binding, tools: [tool] } });
  expect(both.filter((rule) => rule.action === "shell").map((rule) => rule.resource)).toEqual(["bun test *", "git *"]);
});
