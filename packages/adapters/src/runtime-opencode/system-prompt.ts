import { createHash } from "node:crypto";
import type { Host } from "../opencode-client.js";
import { errorText } from "./watch.js";

export interface Fingerprint {
  agent: string;
  hash: string;
}

type Metadata = NonNullable<Parameters<Host["sessions"]["update"]>[0]["metadata"]>;

interface PromptHost {
  sessions: Pick<Host["sessions"], "get" | "update" | "context">;
}

const KEY = "systemPrompt";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function systemFingerprint(agent: string, system: string): Fingerprint | undefined {
  const text = system.trim();
  return text === "" ? undefined : { agent, hash: createHash("sha256").update(text).digest("hex") };
}

export function readFingerprint(metadata: unknown): Fingerprint | undefined {
  const stored = record(record(metadata)?.[KEY]);
  const agent = stored?.["agent"];
  const hash = stored?.["hash"];
  return typeof agent === "string" && typeof hash === "string" ? { agent, hash } : undefined;
}

export function withFingerprint(metadata: Metadata, fingerprint: Fingerprint | undefined): Metadata {
  const rest = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== KEY));
  return fingerprint === undefined ? rest : { ...rest, [KEY]: { agent: fingerprint.agent, hash: fingerprint.hash } };
}

export function needsSystem(previous: Fingerprint | undefined, next: Fingerprint | undefined): next is Fingerprint {
  return next !== undefined && (previous?.agent !== next.agent || previous.hash !== next.hash);
}

function carriesText(context: unknown, text: string): boolean {
  return (
    Array.isArray(context) &&
    context.some((item: unknown) => {
      const message = record(item);
      return message?.["type"] === "user" && typeof message["text"] === "string" && message["text"].includes(text);
    })
  );
}

export async function existingFingerprint(
  host: PromptHost,
  warn: (message: string) => void,
  input: { sessionID: string; agent: string; system: string },
): Promise<Fingerprint | undefined> {
  const stored = readFingerprint((await host.sessions.get({ sessionID: input.sessionID })).metadata);
  const next = systemFingerprint(input.agent, input.system);
  if (stored !== undefined || next === undefined) return stored;
  try {
    const context: unknown = await host.sessions.context({ sessionID: input.sessionID });
    return carriesText(context, input.system.trim()) ? next : undefined;
  } catch (err) {
    warn(`Session ${input.sessionID}: could not inspect history for an earlier system prompt: ${errorText(err)}`);
    return undefined;
  }
}

export async function recordFingerprint(
  host: PromptHost,
  warn: (message: string) => void,
  sessionID: string,
  fingerprint: Fingerprint,
): Promise<void> {
  try {
    const session = await host.sessions.get({ sessionID });
    await host.sessions.update({ sessionID, metadata: withFingerprint(session.metadata ?? {}, fingerprint) });
  } catch (err) {
    warn(`Session ${sessionID}: could not persist the system prompt fingerprint: ${errorText(err)}`);
  }
}

export async function clearFingerprint(host: PromptHost, warn: (message: string) => void, sessionID: string): Promise<void> {
  try {
    const session = await host.sessions.get({ sessionID });
    if (readFingerprint(session.metadata) === undefined) return;
    await host.sessions.update({ sessionID, metadata: withFingerprint(session.metadata ?? {}, undefined) });
  } catch (err) {
    warn(`Session ${sessionID}: could not clear the system prompt fingerprint after compaction: ${errorText(err)}`);
  }
}
