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
  question: "declared",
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
  return `arise-${mcp.id.replace(/[^a-zA-Z0-9-]/g, "-")}-${digest(mcp)}`;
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

function mcpRules(mcps: BoundMcp[]): Rule[] {
  return mcps.flatMap((mcp) => {
    const name = serverName(mcp);
    return [
      { action: `${name}_*`, resource: "*", effect: "allow" },
      { action: "opencode_list_mcp_resources", resource: name, effect: "allow" },
      { action: "opencode_read_mcp_resource", resource: `${name}:*`, effect: "allow" },
    ];
  });
}

function canOptIn(action: string): boolean {
  return TOOL_CLASSES[action] === "safe" || ["shell", "webfetch", "websearch", "question", "external_directory"].includes(action);
}

function allowRules(action: string): Rule[] {
  const allow: Rule = { action, resource: "*", effect: "allow" };
  if (action !== "read") return [allow];
  return [
    allow,
    { action, resource: "*.env", effect: "deny" },
    { action, resource: "*.env.*", effect: "deny" },
    { action, resource: "*.env.example", effect: "allow" },
  ];
}

function globSuffixes(pattern: string, prefix: string): string[] {
  let offsets = new Set([0]);
  for (const char of prefix) {
    const next = new Set<number>();
    for (let offset of offsets) {
      while (pattern[offset] === "*") {
        next.add(offset);
        offset += 1;
      }
      if (pattern[offset] === char || pattern[offset] === "?") next.add(offset + 1);
    }
    offsets = next;
    if (offsets.size === 0) break;
  }
  return Array.from(offsets, (offset) => pattern.slice(offset));
}

function legacyMcpPrefixes(mcps: BoundMcp[]): { legacy: string; current: string }[] {
  return mcps.flatMap((mcp) => {
    const current = `${serverName(mcp)}_`;
    const legacy = `arise-${mcp.id.replace(/[^a-zA-Z0-9_-]/g, "_")}-${digest(mcp)}_`;
    return legacy === current ? [] : [{ legacy, current }];
  });
}

function legacyMcpDenials(action: string, prefixes: ReturnType<typeof legacyMcpPrefixes>): Rule[] {
  return prefixes.flatMap(({ legacy, current }) =>
    globSuffixes(action, legacy).map((suffix): Rule => ({ action: current + suffix, resource: "*", effect: "deny" })),
  );
}

function toggleRules(tools: Record<string, boolean>): Rule[] {
  const rules: Rule[] = [];
  for (const [action, enabled] of Object.entries(tools)) {
    if (action === "*") continue;
    if (!enabled) rules.push({ action: TOOL_CLASSES[action] === "edit" ? "edit" : action, resource: "*", effect: "deny" });
    else if (canOptIn(action)) rules.push(...allowRules(action));
  }
  return rules;
}

function legacyToggleRules(tools: Record<string, boolean>, mcps: BoundMcp[]): Rule[] {
  const prefixes = legacyMcpPrefixes(mcps);
  return Object.entries(tools).flatMap(([action, enabled]) => (!enabled && action !== "*" ? legacyMcpDenials(action, prefixes) : []));
}

export function permissions(profile: Profile): Rule[] {
  const { binding, tools = {} } = profile;
  const rules: Rule[] = [{ action: "*", resource: "*", effect: "deny" }];
  if (tools["*"] !== false) {
    for (const [action, category] of Object.entries(TOOL_CLASSES)) {
      if (category === "safe") rules.push(...allowRules(action));
    }
  }
  return [
    ...rules,
    editRule(binding),
    ...shellRules(binding),
    ...binding.skills.map((skill): Rule => ({ action: "skill", resource: skillName(skill), effect: "allow" })),
    ...mcpRules(binding.mcps),
    ...toggleRules(tools),
    ...legacyToggleRules(tools, binding.mcps),
  ];
}

export function toolObserver(warn: (message: string) => void, knownMcp: () => string[]) {
  const warned = new Set<string>();
  return (name: string): void => {
    if (name in TOOL_CLASSES || knownMcp().some((server) => name.startsWith(`${server}_`)) || warned.has(name)) return;
    warned.add(name);
    warn(`unclassified OpenCode tool/action ${name}; deny-default policy applies`);
  };
}
