import { createHash } from "node:crypto";
import type { AgentBinding, BoundMcp, BoundSkill } from "@arise/sdk/ports";
import adapters from "../../package.json";

export const OPENCODE_VERSION = adapters.dependencies["@opencode/client"];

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

function shellRules(binding: AgentBinding): Rule[] {
  const rules: Rule[] = binding.tools.map((tool) => ({
    action: "shell",
    resource: [tool.command, ...tool.args, "*"].join(" "),
    effect: "allow",
  }));
  for (const pattern of new Set(binding.permissions.shell ?? [])) rules.push({ action: "shell", resource: pattern, effect: "allow" });
  return rules;
}

function editRule(binding: AgentBinding): Rule {
  return { action: "edit", resource: "*", effect: binding.permissions.workspace === "write" ? "allow" : "deny" };
}

export function permissions(profile: Profile): Rule[] {
  const rules: Rule[] = [];
  const all = profile.tools?.["*"];
  if (all !== undefined) rules.push({ action: "*", resource: "*", effect: all ? "allow" : "deny" });
  rules.push(...shellRules(profile.binding), editRule(profile.binding));
  for (const skill of profile.binding.skills) rules.push({ action: "skill", resource: skillName(skill), effect: "allow" });
  for (const mcp of profile.binding.mcps) {
    const name = serverName(mcp);
    rules.push(
      { action: `${name}_*`, resource: "*", effect: "allow" },
      { action: "opencode_list_mcp_resources", resource: name, effect: "allow" },
      { action: "opencode_read_mcp_resource", resource: `${name}:*`, effect: "allow" },
    );
  }
  for (const [action, enabled] of Object.entries(profile.tools ?? {})) {
    if (action !== "*") rules.push({ action, resource: "*", effect: enabled ? "allow" : "deny" });
  }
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
