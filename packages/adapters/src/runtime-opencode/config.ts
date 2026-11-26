import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BoundMcp, BoundSkill } from "@arise/sdk/ports";
import { mcpConfig, type EnvLookup } from "../mcp-attach.js";
import { agentName, permissions, serverName, skillName, type Profile } from "./policy.js";

const DISABLED_AGENTS = ["build", "plan", "general", "explore", "compaction", "title", "summary"];
const LOCKED = [{ action: "*", resource: "*", effect: "deny" }];
const POLICIES = [
  { action: "tool.use", resource: "external_directory:*", effect: "deny" },
  { action: "plugin.use", resource: "*", effect: "deny" },
  { action: "plugin.use", resource: "@tarquinen/opencode-dcp", effect: "allow" },
];

export interface Catalog {
  profiles: Profile[];
  skills: BoundSkill[];
  mcps: BoundMcp[];
}

export interface Rendered {
  config: Record<string, unknown>;
  skills: Map<string, BoundSkill>;
  failed: Map<string, string>;
}

export function render(catalog: Catalog, skillsDirectory: string, lookup: EnvLookup): Rendered {
  const agents: Record<string, object> = {};
  for (const id of DISABLED_AGENTS) agents[id] = { disabled: true };
  agents["arise-locked"] = { mode: "primary", permissions: LOCKED };
  agents["arise-complete"] = { mode: "primary", permissions: LOCKED };
  const skills = new Map<string, BoundSkill>();
  const servers: Record<string, object> = {};
  const failed = new Map<string, string>();
  for (const profile of catalog.profiles) {
    agents[agentName(profile.id)] = {
      mode: "primary",
      ...(profile.model === undefined ? {} : { model: profile.model }),
      permissions: permissions(profile),
    };
  }
  for (const skill of [...catalog.skills, ...catalog.profiles.flatMap((profile) => profile.binding.skills)]) {
    skills.set(skillName(skill), skill);
  }
  for (const mcp of [...catalog.mcps, ...catalog.profiles.flatMap((profile) => profile.binding.mcps)]) {
    try {
      servers[serverName(mcp)] = mcpConfig(mcp, lookup);
    } catch (error) {
      failed.set(serverName(mcp), error instanceof Error ? error.message : String(error));
    }
  }
  const config = {
    $schema: "https://opencode.ai/config.json",
    update: "disable",
    default_agent: "arise-locked",
    permissions: LOCKED,
    agents,
    mcp: { servers },
    skills: [skillsDirectory],
    plugins: ["@tarquinen/opencode-dcp@3.2.1"],
    policies: POLICIES,
    snapshots: false,
    formatter: false,
    lsp: false,
  };
  return { config, skills, failed };
}

export class RuntimeConfig {
  private profiles: Profile[] = [];
  private skills = new Map<string, BoundSkill>();
  private mcps = new Map<string, BoundMcp>();
  private applied = "";
  readonly directory: string;
  readonly path: string;
  private readonly skillsDirectory: string;

  constructor(
    root: string,
    private readonly lookup: EnvLookup,
    private readonly warn: (message: string) => void = () => undefined,
  ) {
    this.directory = join(root, "config");
    this.path = join(this.directory, "opencode.json");
    this.skillsDirectory = join(this.directory, "bound-skills");
    mkdirSync(this.skillsDirectory, { recursive: true, mode: 0o700 });
    this.writeDcp();
    this.commit();
  }

  private writeDcp(): void {
    const path = join(this.directory, "dcp.json");
    if (existsSync(path) || existsSync(join(this.directory, "dcp.jsonc"))) return;
    writeFileSync(
      path,
      JSON.stringify({
        enabled: true,
        autoUpdate: false,
        compress: {
          permission: "allow",
          maxContextLimit: 100000,
          minContextLimit: 100000,
          summaryBuffer: false,
          nudgeFrequency: 1,
          nudgeForce: "strong",
        },
      }),
      { mode: 0o600 },
    );
  }

  replace(profiles: Profile[]): boolean {
    this.profiles = profiles;
    this.skills = new Map();
    this.mcps = new Map();
    for (const problem of this.render().failed) this.warn(`mcp ${problem[0]} is unavailable: ${problem[1]}`);
    return this.drifted();
  }

  needs(profile: Profile): boolean {
    const rendered = this.render(profile);
    for (const mcp of profile.binding.mcps) {
      const reason = rendered.failed.get(serverName(mcp));
      if (reason !== undefined) throw new Error(`mcp ${mcp.id} is unavailable: ${reason}`);
    }
    return JSON.stringify(rendered.config) !== this.applied;
  }

  commit(profile?: Profile): string[] {
    if (profile !== undefined) this.include(profile);
    const rendered = this.render();
    for (const [name, skill] of rendered.skills) this.materialize(name, skill);
    const text = JSON.stringify(rendered.config);
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(rendered.config, null, 2), { mode: 0o600 });
    renameSync(temporary, this.path);
    this.applied = text;
    return [...rendered.skills.keys()];
  }

  agents(): string[] {
    return this.profiles.map((profile) => agentName(profile.id));
  }

  servers(): string[] {
    const names = new Set<string>();
    for (const profile of this.profiles) for (const mcp of profile.binding.mcps) names.add(serverName(mcp));
    for (const mcp of this.mcps.values()) names.add(serverName(mcp));
    return [...names];
  }

  private drifted(): boolean {
    return JSON.stringify(this.render().config) !== this.applied;
  }

  private include(profile: Profile): void {
    if (!this.profiles.some((known) => known.id === profile.id)) this.profiles = [...this.profiles, profile];
    for (const skill of profile.binding.skills) this.skills.set(skillName(skill), skill);
    for (const mcp of profile.binding.mcps) this.mcps.set(serverName(mcp), mcp);
  }

  private render(extra?: Profile): Rendered {
    const profiles =
      extra !== undefined && !this.profiles.some((known) => known.id === extra.id) ? [...this.profiles, extra] : this.profiles;
    const skills = [...this.skills.values(), ...(extra?.binding.skills ?? [])];
    const mcps = [...this.mcps.values(), ...(extra?.binding.mcps ?? [])];
    return render({ profiles, skills, mcps }, this.skillsDirectory, this.lookup);
  }

  private materialize(name: string, skill: BoundSkill): void {
    const directory = join(this.skillsDirectory, name);
    const file = join(directory, "SKILL.md");
    const content = `---\nname: ${name}\ndescription: ${JSON.stringify(skill.description || skill.id)}\n---\n${skill.body}`;
    if (existsSync(file) && readFileSync(file, "utf8") === content) return;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, content, { mode: 0o600 });
  }
}
