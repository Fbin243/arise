import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readAgentSkills, type AgentSkillAsset as AgentSkill } from "./bundle-assets.js";
import { agentDestination, safeAgentPath, type AgentRoots } from "./agent-paths.js";
import { CliError } from "./output.js";

export interface AgentLocalApproval {
  operation: "install" | "remove" | "connect";
  dest: string;
  agent: string;
  scope: string;
  requestHash: string;
  files: readonly { name: string; hash: string }[];
}

export interface AgentDistributionOptions {
  readSkills?: () => Promise<readonly AgentSkill[]>;
  roots: AgentRoots;
  executable: string;
  ariseHome?: string;
  apiUrl?: string;
  authorize?: (request: Readonly<AgentLocalApproval>) => Promise<boolean>;
}

export interface AgentSelection {
  agent: string;
  scope: string;
  dest?: string;
  apply?: boolean;
  dryRun?: boolean;
  approval?: string;
}

interface OwnedSkill {
  name: string;
  hash: string;
}

interface Ownership {
  version: 1;
  agent: string;
  scope: string;
  files: OwnedSkill[];
}

const manifestName = ".arise-agent-skills.json";

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function validName(name: string): boolean {
  return /^[a-z][a-z0-9-]{0,79}$/u.test(name);
}

function validFile(path: string): boolean {
  return path.split("/").every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(part)) && !path.includes("\\");
}

export async function bundledAgentSkills(options: AgentDistributionOptions): Promise<readonly AgentSkill[]> {
  const skills = await (options.readSkills ?? readAgentSkills)();
  const names = new Set<string>();
  for (const skill of skills) {
    if (!validName(skill.name) || names.has(skill.name) || !skill.files["SKILL.md"]?.trim()) throw new Error("Invalid bundled skill");
    for (const [path, text] of Object.entries(skill.files)) {
      if (!validFile(path) || !text.trim()) throw new Error("Invalid bundled skill file");
    }
    names.add(skill.name);
  }
  if (skills.length === 0) throw new Error("External agent skill bundle is unavailable");
  return skills;
}

async function optionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

function ownedSkill(value: unknown): value is OwnedSkill {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    validFile(value.name) &&
    value.name.includes("/") &&
    "hash" in value &&
    typeof value.hash === "string" &&
    /^[a-f0-9]{64}$/u.test(value.hash)
  );
}

function parseOwnership(text: string): Ownership {
  const value: unknown = JSON.parse(text);
  if (
    typeof value !== "object" ||
    value === null ||
    !("version" in value) ||
    value.version !== 1 ||
    !("agent" in value) ||
    typeof value.agent !== "string" ||
    !("scope" in value) ||
    typeof value.scope !== "string" ||
    !("files" in value) ||
    !Array.isArray(value.files) ||
    !value.files.every(ownedSkill)
  )
    throw new Error("Invalid ownership manifest");
  if (new Set(value.files.map((file) => file.name)).size !== value.files.length) throw new Error("Duplicate ownership entry");
  return { version: 1, agent: value.agent, scope: value.scope, files: value.files };
}

async function ownership(dest: string, selection: AgentSelection): Promise<Ownership | undefined> {
  const path = await safeAgentPath(join(dest, manifestName), dest);
  const text = await optionalText(path);
  if (text === undefined) return undefined;
  const value = parseOwnership(text);
  if (value.agent !== selection.agent || value.scope !== selection.scope)
    throw new Error("Destination belongs to a different agent or scope");
  return value;
}

function selectAgent(selection: AgentSelection): void {
  if (!validName(selection.agent)) throw new Error("Explicit --agent is required");
  if (selection.scope !== "user" && selection.scope !== "project") throw new Error("Explicit --scope user|project is required");
  if (selection.apply && selection.dryRun) throw new Error("--apply and --dry-run are mutually exclusive");
}

function skillPath(dest: string, name: string): Promise<string> {
  return safeAgentPath(join(dest, name), dest);
}

function inspectFiles(dest: string, files: readonly OwnedSkill[]) {
  return Promise.all(
    files.map(async (file) => {
      const text = await optionalText(await skillPath(dest, file.name));
      let status = "missing";
      if (text !== undefined) status = hash(text) === file.hash ? "unchanged" : "modified";
      return { name: file.name, status };
    }),
  );
}

async function assertUnmodified(dest: string, owner: Ownership | undefined): Promise<void> {
  if (!owner) return;
  const inspected = await inspectFiles(dest, owner.files);
  if (inspected.some((file) => file.status === "modified"))
    throw new Error("Modified owned skills conflict; preserve a backup and resolve manually");
}

async function installPlan(dest: string, skills: readonly AgentSkill[], owner: Ownership | undefined) {
  const files: OwnedSkill[] = [];
  for (const skill of skills) {
    for (const [relativePath, content] of Object.entries(skill.files)) {
      const name = `${skill.name}/${relativePath}`;
      const path = await skillPath(dest, name);
      const text = await optionalText(path);
      const previous = owner?.files.find((file) => file.name === name);
      if (text !== undefined && previous === undefined) throw new Error(`Unowned skill conflicts: ${name}`);
      files.push({ name, hash: hash(content) });
    }
  }
  return files;
}

async function approveChange(
  options: AgentDistributionOptions,
  input: { dest: string; selection: AgentSelection; operation: "install" | "remove"; files: readonly OwnedSkill[] },
): Promise<string> {
  const { agent, scope } = input.selection;
  const approval = hash(JSON.stringify({ operation: input.operation, dest: input.dest, agent, scope, files: input.files }));
  if (input.selection.apply && input.selection.approval !== approval)
    throw new Error("Approval required: preview the exact changes and pass --apply --approval <preview hash> after consent");
  if (input.selection.apply) {
    if (options.authorize === undefined)
      throw new CliError(
        "APPROVAL_CHANNEL_REQUIRED",
        "A trusted local approval channel is required; flags and hashes are not human consent",
      );
    const request: AgentLocalApproval = {
      operation: input.operation,
      dest: input.dest,
      agent,
      scope,
      requestHash: approval,
      files: input.files,
    };
    if (!(await options.authorize(request))) throw new CliError("APPROVAL_DENIED", "Local setup changes were not approved");
  }
  return approval;
}

async function recheckOwnership(dest: string, selection: AgentSelection, expected: Ownership | undefined): Promise<void> {
  const current = await ownership(dest, selection);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error("Ownership changed during approval; preview again");
  await assertUnmodified(dest, current);
}

export async function distributeAgentSkills(
  options: AgentDistributionOptions,
  selection: AgentSelection,
  operation: "install" | "verify" | "remove",
) {
  selectAgent(selection);
  const dest = await agentDestination({ ...selection, roots: options.roots });
  const owner = await ownership(dest, selection);
  if (operation === "verify") {
    const files = await inspectFiles(dest, owner?.files ?? []);
    return {
      operation,
      dest,
      owned: owner !== undefined,
      ok: owner !== undefined && files.every((file) => file.status === "unchanged"),
      files,
    };
  }
  await assertUnmodified(dest, owner);
  if (operation === "remove") return removeSkills(options, { dest, selection, owner });
  const skills = await bundledAgentSkills(options);
  const files = await installPlan(dest, skills, owner);
  const stale = owner?.files.filter((file) => !files.some((next) => next.name === file.name)) ?? [];
  if (stale.length) throw new Error("Installed bundle has obsolete owned files; remove it before installing this version");
  const approval = await approveChange(options, { dest, selection, operation, files });
  if (selection.apply) {
    await recheckOwnership(dest, selection, owner);
    await installPlan(dest, skills, owner);
    await writeSkills({ dest, selection, skills, files });
  }
  return { operation, dest, applied: selection.apply === true, files, manualExport: true, approval };
}

async function writeSkills(input: { dest: string; selection: AgentSelection; skills: readonly AgentSkill[]; files: OwnedSkill[] }) {
  await mkdir(input.dest, { recursive: true, mode: 0o700 });
  for (const skill of input.skills) {
    for (const [relativePath, content] of Object.entries(skill.files)) {
      const path = await skillPath(input.dest, `${skill.name}/${relativePath}`);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, content, { mode: 0o600 });
    }
  }
  const value: Ownership = { version: 1, agent: input.selection.agent, scope: input.selection.scope, files: input.files };
  await writeFile(join(input.dest, manifestName), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

async function removeSkills(
  options: AgentDistributionOptions,
  input: { dest: string; selection: AgentSelection; owner: Ownership | undefined },
) {
  const { dest, selection, owner } = input;
  if (!owner) throw new Error("No ownership manifest; refusing removal");
  const approval = await approveChange(options, { dest, selection, operation: "remove", files: owner.files });
  if (selection.apply) {
    await recheckOwnership(dest, selection, owner);
    for (const file of owner.files) {
      const path = await skillPath(dest, file.name);
      if ((await optionalText(path)) !== undefined) {
        await unlink(path);
        const directory = dirname(path);
        if ((await readdir(directory)).length === 0) await rmdir(directory);
      }
    }
    await unlink(await safeAgentPath(join(dest, manifestName), dest));
  }
  return { operation: "remove", dest, applied: selection.apply === true, files: owner.files, approval };
}

function connectionEnvironment(options: AgentDistributionOptions): Record<string, string> {
  const environment: Record<string, string> = {};
  if (options.ariseHome !== undefined) {
    if (!options.ariseHome.startsWith("/")) throw new Error("ARISE_HOME must be absolute");
    environment["ARISE_HOME"] = options.ariseHome;
  }
  if (options.apiUrl !== undefined) {
    const url = new URL(options.apiUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw new Error("Only credential-free loopback daemon URLs can be exported");
    environment["ARISE_API_URL"] = url.origin;
  }
  return environment;
}

export function agentConnectionExport(options: AgentDistributionOptions, selection: AgentSelection) {
  selectAgent(selection);
  if (!options.executable.startsWith("/")) throw new Error("MCP executable must be an absolute installed arise path");
  if (selection.apply) throw new Error("Client schema/version is unverified; automatic configuration is unavailable");
  return {
    agent: selection.agent,
    scope: selection.scope,
    manual: true,
    supportedAdapter: false,
    command: [options.executable, "mcp", "serve"],
    environment: connectionEnvironment(options),
    instructions:
      "Map this command array into the MCP configuration documented by your installed client version. No configuration was changed. Reconnect and verify capabilities; a printed command does not prove connection.",
  };
}
