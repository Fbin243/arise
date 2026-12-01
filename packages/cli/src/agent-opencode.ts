import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { mergeOpenCodeServer } from "./agent-opencode-json.js";
import { safeAgentPath, within, type AgentRoots } from "./agent-paths.js";
import { CliError } from "./output.js";

export interface OpenCodeApproval {
  operation: "connect";
  dest: string;
  agent: "opencode";
  scope: string;
  requestHash: string;
  files: readonly { name: string; hash: string }[];
}

export interface OpenCodeConnectionOptions {
  roots: AgentRoots;
  executable: string;
  ariseHome?: string;
  apiUrl?: string;
  authorize?: (request: Readonly<OpenCodeApproval>) => Promise<boolean>;
}

export interface OpenCodeSelection {
  configPath: string;
  clientVersion: string;
  scope: "user" | "project";
  apply?: boolean;
  dryRun?: boolean;
  approval?: string;
}

interface Snapshot {
  content: string;
  fingerprint: string;
}

export const openCodeConfigEvidence = {
  version: "2.3.2",
  package: "@opencode/schema@2.3.2",
  references: [
    "packages/adapters/package.json:12",
    "bun.lock:350-354",
    "@opencode/schema/package.json:3-4",
    "@opencode/schema/dist/config.js:83-85",
    "@opencode/schema/dist/config.js:120-124",
    "@opencode/schema/dist/config/mcp.js:11-14",
    "@opencode/schema/dist/mcp.js:21-28",
  ],
  location: "Explicit existing JSON/JSONC document only; no discovery or default-path claim",
} as const;

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function absolute(value: string, label: string): string {
  if (!isAbsolute(value) || value.includes("\0") || value.split(/[\\/]/u).includes(".."))
    throw new Error(`${label} must be an absolute path without traversal`);
  return resolve(value);
}

function connection(options: Pick<OpenCodeConnectionOptions, "executable" | "ariseHome" | "apiUrl">) {
  const command = [absolute(options.executable, "MCP executable"), "mcp", "serve"];
  const environment: Record<string, string> = {};
  if (options.ariseHome !== undefined) environment["ARISE_HOME"] = absolute(options.ariseHome, "ARISE_HOME");
  if (options.apiUrl !== undefined) {
    const url = new URL(options.apiUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error("MCP export requires a credential-free loopback daemon origin");
    environment["ARISE_API_URL"] = url.origin;
  }
  return { type: "local", command, environment };
}

export function previewOpenCodeConfig(
  text: string,
  options: Pick<OpenCodeConnectionOptions, "executable" | "ariseHome" | "apiUrl">,
  version: string,
) {
  if (version !== openCodeConfigEvidence.version) throw new Error("Unverified OpenCode version; use manual command export");
  return mergeOpenCodeServer(text, connection(options));
}

async function configPath(options: OpenCodeConnectionOptions, selection: OpenCodeSelection): Promise<string> {
  if (selection.scope !== "user" && selection.scope !== "project") throw new Error("Explicit user or project scope is required");
  const path = await safeAgentPath(selection.configPath, options.roots[selection.scope]);
  if (within(options.roots.source, path)) throw new Error("Source-tree client configuration is forbidden");
  if (!/\.jsonc?$/u.test(path)) throw new Error("Only explicit JSON/JSONC documents are supported; export manually");
  return path;
}

async function snapshot(path: string): Promise<Snapshot> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n) throw new Error("Configuration must be a regular, non-hard-linked file");
    if (before.size > 1_048_576n) throw new Error("Configuration exceeds the supported preview size");
    const bytes = await handle.readFile();
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const after = await handle.stat({ bigint: true });
    const current = await lstat(path, { bigint: true });
    const identity = (stat: typeof before) => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    if (identity(before) !== identity(after) || identity(after) !== identity(current))
      throw new Error("Configuration changed while reading; preview again");
    return { content, fingerprint: `${identity(after)}:${hash(content)}` };
  } finally {
    await handle.close();
  }
}

async function recheck(path: string, expected: Snapshot, input: { options: OpenCodeConnectionOptions; selection: OpenCodeSelection }) {
  await configPath(input.options, input.selection);
  const current = await snapshot(path);
  if (current.fingerprint !== expected.fingerprint) throw new Error("Configuration changed during approval; preview again");
}

async function privateFile(path: string, content: string): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeConfig(
  path: string,
  before: Snapshot,
  content: string,
  input: { options: OpenCodeConnectionOptions; selection: OpenCodeSelection },
): Promise<string> {
  await recheck(path, before, input);
  const backup = join(dirname(path), `.${basename(path)}.arise-backup-${randomUUID()}`);
  const temporary = join(dirname(path), `.${basename(path)}.arise-write-${randomUUID()}`);
  await privateFile(backup, before.content);
  await privateFile(temporary, content);
  try {
    await recheck(path, before, input);
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary);
    throw error;
  }
  return backup;
}

function manual(options: OpenCodeConnectionOptions, selection: OpenCodeSelection) {
  const server = connection(options);
  return {
    agent: "opencode",
    scope: selection.scope,
    clientVersion: selection.clientVersion,
    manual: true,
    supportedAdapter: false,
    applied: false,
    command: server.command,
    environment: server.environment,
    evidence: openCodeConfigEvidence,
    instructions:
      "Only OpenCode 2.3.2 has locally verified configuration schema evidence. For other versions, map this command array and nonsecret environment using that installed client's documented MCP settings. No configuration was read or changed. Reconnect and verify arise_system_status; exported settings do not prove connection.",
  };
}

export async function connectOpenCode(options: OpenCodeConnectionOptions, selection: OpenCodeSelection) {
  if (selection.apply && selection.dryRun) throw new Error("--apply and --dry-run are mutually exclusive");
  if (selection.clientVersion !== openCodeConfigEvidence.version) {
    if (selection.apply) throw new Error("Unverified OpenCode version; automatic configuration is unavailable");
    return manual(options, selection);
  }
  const path = await configPath(options, selection);
  const before = await snapshot(path);
  const preview = previewOpenCodeConfig(before.content, options, selection.clientVersion);
  const files = [{ name: basename(path), hash: hash(preview.content) }];
  const normalized = {
    operation: "connect" as const,
    dest: path,
    agent: "opencode" as const,
    scope: selection.scope,
    clientVersion: selection.clientVersion,
    beforeHash: hash(before.content),
    files,
  };
  const approval = hash(JSON.stringify(normalized));
  let backup: string | undefined;
  if (selection.apply && preview.changed) {
    if (selection.approval !== approval) throw new CliError("CONFIRMATION_REQUIRED", "Exact preview approval hash is required");
    if (!options.authorize)
      throw new CliError("CONFIRMATION_REQUIRED", "A trusted local approval channel is required; flags are not human consent");
    if (!(await options.authorize({ ...normalized, requestHash: approval })))
      throw new CliError("CONFIRMATION_REQUIRED", "Local configuration approval denied");
    backup = await writeConfig(path, before, preview.content, { options, selection });
  }
  return {
    agent: "opencode",
    scope: selection.scope,
    clientVersion: selection.clientVersion,
    configPath: path,
    manual: false,
    supportedAdapter: true,
    applied: selection.apply === true && preview.changed,
    changed: preview.changed,
    approval,
    files,
    backup,
    evidence: openCodeConfigEvidence,
    server: connection(options),
    instructions:
      "Only the arise MCP entry is inserted; other settings remain byte-for-byte unchanged. Reconnect and verify arise_system_status. A configuration write does not prove the host connected.",
  };
}
