import { createHash } from "node:crypto";
import type { AgentBinding, BoundMcp, BoundSkill } from "@arise/sdk/ports";

export const OPENCODE_VERSION = "2.3.0";

export const TOOL_CLASSES: Readonly<Record<string, "safe" | "edit" | "declared" | "denied">> = {
  read: "safe",
  glob: "safe",
  grep: "safe",
  list: "safe",
  todowrite: "safe",
  todoread: "safe",
  compress: "safe",
  edit: "edit",
  write: "edit",
  patch: "edit",
  shell: "declared",
  skill: "declared",
  webfetch: "declared",
  websearch: "declared",
  subagent: "denied",
  execute: "denied",
  browser: "denied",
  question: "denied",
  generate_image: "denied",
  opencode_session_rename: "denied",
  opencode_session_move: "denied",
  opencode_worktree_create: "denied",
  opencode_worktree_list: "denied",
  opencode_worktree_remove: "denied",
  opencode_list_mcp_resources: "declared",
  opencode_read_mcp_resource: "declared",
};

export interface Rule {
  action: string;
  resource: string;
  effect: "allow" | "deny";
}

export interface Profile {
  id: string;
  model?: string;
  binding: AgentBinding;
  tools?: Record<string, boolean>;
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

export function agentName(id: string): string {
  return `arise-${id}`;
}

export function skillName(skill: BoundSkill): string {
  return `arise-${skill.id.replace(/[^a-zA-Z0-9_-]/g, "_")}-${digest([skill.id, skill.description, skill.body])}`;
}

export function serverName(mcp: BoundMcp): string {
  return `arise-${mcp.id.replace(/[^a-zA-Z0-9_-]/g, "_")}-${digest(mcp)}`;
}

export function permissions(profile: Profile): Rule[] {
  const rules: Rule[] = [{ action: "*", resource: "*", effect: "deny" }];
  for (const [action, category] of Object.entries(TOOL_CLASSES)) {
    if (category === "safe") rules.push({ action, resource: "*", effect: "allow" });
  }
  rules.push({ action: "edit", resource: "*", effect: profile.binding.permissions.workspace === "write" ? "allow" : "deny" });
  for (const tool of profile.binding.tools) {
    rules.push({ action: "shell", resource: [tool.command, ...tool.args, "*"].join(" "), effect: "allow" });
  }
  for (const action of ["webfetch", "websearch"]) {
    if (profile.tools?.[action] === true) rules.push({ action, resource: "*", effect: "allow" });
  }
  for (const skill of profile.binding.skills) rules.push({ action: "skill", resource: skillName(skill), effect: "allow" });
  for (const mcp of profile.binding.mcps) {
    const name = serverName(mcp);
    rules.push(
      { action: `${name}_*`, resource: "*", effect: "allow" },
      { action: "opencode_list_mcp_resources", resource: name, effect: "allow" },
      { action: "opencode_read_mcp_resource", resource: `${name}:*`, effect: "allow" },
    );
  }
  for (const [action, category] of Object.entries(TOOL_CLASSES)) {
    if (category === "denied") rules.push({ action, resource: "*", effect: "deny" });
  }
  rules.push({ action: "external_directory", resource: "*", effect: "deny" });
  return rules;
}

export function toolObserver(warn: (message: string) => void, knownMcp: () => string[]) {
  const warned = new Set<string>();
  return (name: string): void => {
    if (name in TOOL_CLASSES || knownMcp().some((server) => name.startsWith(`${server}_`)) || warned.has(name)) return;
    warned.add(name);
    warn(`unclassified OpenCode tool/action ${name}; deny-default policy applies`);
  };
}
