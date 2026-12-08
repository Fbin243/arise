import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { agentName, permissions, type Rule, serverName, skillName, TOOL_CLASSES, toolObserver } from "./policy.js";
import { profile } from "./test-profile.js";

function matches(pattern: string, value: string): boolean {
  const regex = pattern
    .split("*")
    .map((part) => part.split("?").map(RegExp.escape).join("."))
    .join(".*");
  return new RegExp(`^${regex}$`).test(value) || (pattern.endsWith(" *") && pattern.slice(0, -2) === value);
}

function effect(rules: Rule[], action: string, resource = "*"): Rule["effect"] | undefined {
  return rules.findLast((rule) => matches(rule.action, action) && matches(rule.resource, resource))?.effect;
}

test("classifies the documented tools and utilities", () => {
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
  expect(documented.filter((name) => TOOL_CLASSES[name] === undefined)).toEqual([]);
  expect(agentName("reader")).toBe("arise-reader");
});

test("denies by default without tool options and grants only safe actions for workspace read", () => {
  const rules = permissions(profile);
  expect(rules[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
  for (const [action, category] of Object.entries(TOOL_CLASSES)) {
    expect([action, effect(rules, action)]).toEqual([action, category === "safe" ? "allow" : "deny"]);
  }
  expect(effect(rules, "unknown_future_tool")).toBe("deny");
  expect(effect(rules, "external_directory", "/outside/*")).toBe("deny");
});

test("requires workspace write and uses the shared edit action for all mutations", () => {
  const writer = { ...profile, binding: { ...profile.binding, permissions: { workspace: "write" as const } } };
  expect(effect(permissions(writer), "edit", "file.txt")).toBe("allow");
  for (const alias of ["edit", "write", "patch"]) {
    const read = permissions({ ...profile, tools: { [alias]: true } });
    const write = permissions({ ...writer, tools: { [alias]: false, edit: alias !== "edit" } });
    expect(effect(read, "edit", "file.txt")).toBe("deny");
    expect(effect(write, "edit", "file.txt")).toBe("deny");
    expect(write.some(({ action }) => action === "write" || action === "patch")).toBe(false);
  }
});

test("protects dotenv files whenever read is granted without reopening denied reads", () => {
  for (const tools of [{}, { "*": false, read: true }]) {
    const rules = permissions({ ...profile, tools });
    expect(effect(rules, "read", "src/ordinary.txt")).toBe("allow");
    expect(effect(rules, "read", "src/.env")).toBe("deny");
    expect(effect(rules, "read", "src/.env.local")).toBe("deny");
    expect(effect(rules, "read", "src/service.env")).toBe("deny");
    expect(effect(rules, "read", "src/.env.example")).toBe("allow");
  }
  for (const tools of [{ "*": false }, { read: false }]) {
    expect(effect(permissions({ ...profile, tools }), "read", ".env.example")).toBe("deny");
  }
});

test("does not grant an unbound MCP server whose ID extends the bound action prefix", () => {
  const bound = { id: "docs", description: "", url: "https://example.test/mcp", args: [], env: {}, headers: {} };
  const name = serverName(bound);
  const unbound = serverName({ ...bound, id: `${name.slice("arise-".length)}_other` });
  const rules = permissions({ ...profile, binding: { ...profile.binding, mcps: [bound] } });
  expect(effect(rules, `${name}_lookup`)).toBe("allow");
  expect(effect(rules, `${unbound}_lookup`)).toBe("deny");
  expect(unbound.startsWith(name)).toBe(true);
  expect(unbound).not.toContain("_");
});

test("preserves legacy exact and wildcard denials for renamed bound MCP servers", () => {
  const mcp = { id: "private_docs", description: "", url: "https://example.test/mcp", args: [], env: {}, headers: {} };
  const hash = createHash("sha256").update(JSON.stringify(mcp)).digest("hex").slice(0, 16);
  const legacy = `arise-private_docs-${hash}`;
  const current = serverName(mcp);
  const bound = { ...profile, binding: { ...profile.binding, mcps: [mcp] } };
  const rules = permissions({
    ...bound,
    tools: { [`${legacy}_delete`]: false, "arise-private_?ocs-*_export_*": false, [`${legacy}_lookup`]: true },
  });
  expect(effect(rules, `${current}_delete`)).toBe("deny");
  expect(effect(rules, `${current}_export_daily`)).toBe("deny");
  expect(effect(rules, `${current}_daily_export`)).toBe("allow");
  expect(effect(rules, `${current}_lookup`)).toBe("allow");
  expect(effect(rules, `${legacy}_lookup`)).toBe("deny");
  const blocked = permissions({ ...bound, tools: { [`${legacy}_*`]: false } });
  expect(effect(blocked, `${current}_lookup`)).toBe("deny");
  expect(effect(blocked, "opencode_list_mcp_resources", current)).toBe("allow");
});

test("maps edits, exact command prefixes, skills, web opt-ins and scoped MCP tools/resources", () => {
  const skill = { id: "style", description: "", body: "Follow style", path: "/source" };
  const mcp = { id: "docs", description: "", url: "https://example.test/mcp", args: [], env: {}, headers: {} };
  const otherServer = serverName({ ...mcp, headers: { token: "different" } });
  const name = serverName(mcp);
  const rules = permissions({
    ...profile,
    binding: {
      ...profile.binding,
      permissions: { workspace: "write", shell: ["git diff *"] },
      skills: [skill],
      tools: [{ id: "test", description: "", command: "bun", args: ["test"], env: {} }],
      mcps: [mcp],
    },
    tools: {
      "*": false,
      glob: true,
      skill: true,
      webfetch: true,
      websearch: true,
      "arise-*": true,
      [`${otherServer}_lookup`]: true,
      opencode_list_mcp_resources: true,
      opencode_read_mcp_resource: true,
    },
  });
  expect(rules[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
  expect(effect(rules, "edit", "file.txt")).toBe("allow");
  expect(effect(rules, "read", "file.txt")).toBe("deny");
  expect(effect(rules, "glob", "*.txt")).toBe("allow");
  expect(effect(rules, "shell", "bun test")).toBe("allow");
  expect(effect(rules, "shell", "git diff --stat")).toBe("allow");
  expect(effect(rules, "shell", "bun run build")).toBe("deny");
  expect(effect(rules, "skill", skillName(skill))).toBe("allow");
  expect(effect(rules, "skill", skill.id)).toBe("deny");
  expect(effect(rules, "skill", skillName({ ...skill, body: "other" }))).toBe("deny");
  expect(effect(rules, `${name}_lookup`)).toBe("allow");
  expect(effect(rules, `${otherServer}_lookup`)).toBe("deny");
  expect(effect(rules, "opencode_list_mcp_resources", name)).toBe("allow");
  expect(effect(rules, "opencode_list_mcp_resources", otherServer)).toBe("deny");
  expect(effect(rules, "opencode_read_mcp_resource", `${name}:fixture://a/b`)).toBe("allow");
  expect(effect(rules, "opencode_read_mcp_resource", `${otherServer}:fixture://a/b`)).toBe("deny");
  expect(effect(rules, "webfetch", "https://example.test")).toBe("allow");
  expect(effect(rules, "websearch", "example")).toBe("allow");
});

test("preserves shell and external directory opt-ins and explicit skill, MCP and safe-action denials", () => {
  const skill = { id: "style", description: "", body: "Follow style", path: "/source" };
  const mcp = { id: "docs", description: "", url: "https://example.test/mcp", args: [], env: {}, headers: {} };
  const mcpActions = { [`${serverName(mcp)}_*`]: false, opencode_list_mcp_resources: false, opencode_read_mcp_resource: false };
  const granted = permissions({
    ...profile,
    binding: { ...profile.binding, skills: [skill], mcps: [mcp] },
    tools: { shell: true, external_directory: true, read: false, skill: false, ...mcpActions },
  });
  expect(effect(granted, "shell", "bun run build")).toBe("allow");
  expect(effect(granted, "external_directory", "/outside/*")).toBe("allow");
  expect(effect(granted, "read", "file.txt")).toBe("deny");
  expect(effect(granted, "skill", skillName(skill))).toBe("deny");
  expect(effect(granted, `${serverName(mcp)}_lookup`)).toBe("deny");
  expect(effect(granted, "opencode_list_mcp_resources", serverName(mcp))).toBe("deny");
  expect(effect(granted, "opencode_read_mcp_resource", `${serverName(mcp)}:fixture://a`)).toBe("deny");
});

test("cannot opt into unbound or forbidden capabilities through broad or arbitrary overrides", () => {
  const rules = permissions({
    ...profile,
    tools: { "*": true, skill: true, subagent: true, execute: true, custom_tool: true },
  });
  expect(rules).toEqual(permissions(profile));
});

test("grants question only when the agent opts in and honors an explicit denial", () => {
  expect(effect(permissions(profile), "question")).toBe("deny");
  expect(effect(permissions({ ...profile, tools: { question: true } }), "question")).toBe("allow");
  expect(effect(permissions({ ...profile, tools: { question: false } }), "question")).toBe("deny");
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

test("emits one allow rule per permissions.shell pattern without a shell-wide grant", () => {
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
  expect(effect(denied, "shell", "git diff")).toBe("deny");
  const tool = { id: "t", description: "", command: "bun", args: ["test"], env: {} };
  const both = permissions({ ...withShell(["git *"]), binding: { ...withShell(["git *"]).binding, tools: [tool] } });
  expect(both.filter((rule) => rule.action === "shell").map((rule) => rule.resource)).toEqual(["bun test *", "git *"]);
});
