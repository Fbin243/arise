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

test("denies everything before baseline discovery and explicit capability grants", () => {
  const rules = permissions(profile);
  expect(rules[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
  expect(rules).toContainEqual({ action: "read", resource: "*", effect: "allow" });
  expect(rules).toContainEqual({ action: "edit", resource: "*", effect: "deny" });
  expect(rules.filter((rule) => rule.effect === "allow").every((rule) => TOOL_CLASSES[rule.action] === "safe")).toBe(true);
  expect(rules).toContainEqual({ action: "question", resource: "*", effect: "deny" });
  expect(rules).toContainEqual({ action: "subagent", resource: "*", effect: "deny" });
  expect(rules).toContainEqual({ action: "execute", resource: "*", effect: "deny" });
  expect(rules).toContainEqual({ action: "browser", resource: "*", effect: "deny" });
  expect(rules.at(-1)).toEqual({ action: "external_directory", resource: "*", effect: "deny" });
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
    tools: { webfetch: true, websearch: true, shell: true, question: true, execute: true },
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
