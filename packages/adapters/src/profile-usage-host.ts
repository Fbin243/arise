import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

export interface ClaudeHostCredential {
  accessToken: string;
  expiresAt?: number;
  subscriptionType?: string;
}

export interface ClaudeHostSources {
  platform: string;
  configDir: string;
  keychain(): Promise<string | undefined>;
  readFile(path: string): Promise<string | undefined>;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function decode(text: string): string {
  const trimmed = text.trim();
  return /^(?:[0-9a-f]{2})+$/i.test(trimmed) && !trimmed.startsWith("{") ? Buffer.from(trimmed, "hex").toString("utf8") : trimmed;
}

export function parseClaudeHostCredential(text: string): ClaudeHostCredential | undefined {
  let value: unknown;
  try {
    value = JSON.parse(decode(text));
  } catch {
    return undefined;
  }
  const oauth = record(record(value)?.["claudeAiOauth"]);
  const token = oauth?.["accessToken"];
  if (typeof token !== "string" || token.length === 0) return undefined;
  const expires = oauth?.["expiresAt"];
  const subscription = oauth?.["subscriptionType"];
  return {
    accessToken: token,
    ...(typeof expires === "number" && Number.isFinite(expires) ? { expiresAt: expires } : {}),
    ...(typeof subscription === "string" && subscription.length > 0 ? { subscriptionType: subscription } : {}),
  };
}

export function claudePlanLabel(subscriptionType: string): string {
  return subscriptionType.charAt(0).toUpperCase() + subscriptionType.slice(1);
}

export async function readClaudeHostCredential(
  sources: ClaudeHostSources = defaultClaudeHostSources(),
): Promise<ClaudeHostCredential | undefined> {
  const readers: (() => Promise<string | undefined>)[] = [];
  if (sources.platform === "darwin") readers.push(() => sources.keychain());
  readers.push(() => sources.readFile(join(sources.configDir, ".credentials.json")));
  for (const read of readers) {
    const text = await read();
    const credential = text === undefined ? undefined : parseClaudeHostCredential(text);
    if (credential) return credential;
  }
  return undefined;
}

export function claudeKeychainService(configDir?: string): string {
  const suffix = configDir === undefined ? "" : `-${createHash("sha256").update(configDir.normalize("NFC")).digest("hex").slice(0, 8)}`;
  return `Claude Code-credentials${suffix}`;
}

async function keychainText(configDir?: string): Promise<string | undefined> {
  try {
    const process = Bun.spawn(["security", "find-generic-password", "-s", claudeKeychainService(configDir), "-w"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 5000,
    });
    const [text, code] = await Promise.all([new Response(process.stdout).text(), process.exited]);
    return code === 0 ? text : undefined;
  } catch {
    return undefined;
  }
}

async function fileText(path: string): Promise<string | undefined> {
  try {
    const file = Bun.file(path);
    return (await file.exists()) ? await file.text() : undefined;
  } catch {
    return undefined;
  }
}

export function defaultClaudeHostSources(configDir?: string, secureConfigDir?: string): ClaudeHostSources {
  const keychainDir = secureConfigDir === "" ? undefined : (secureConfigDir ?? configDir);
  return {
    platform: process.platform,
    configDir: configDir ?? join(homedir(), ".claude"),
    keychain: () => keychainText(keychainDir),
    readFile: fileText,
  };
}
