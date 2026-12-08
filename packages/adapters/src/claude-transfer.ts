import type { ClaudeAccounts } from "./claude-accounts.js";
import type { Host } from "./opencode-client.js";

interface Transfer {
  sessionID: string;
  expected: string;
  credential: string;
}

export async function transferClaudeSession(
  accounts: ClaudeAccounts,
  worker: (credential: string) => Promise<Host>,
  transfer: Transfer,
): Promise<void> {
  const { sessionID, expected, credential } = transfer;
  if (accounts.credential(sessionID) !== expected) throw new Error("Native session account changed during transfer");
  if (expected === credential || accounts.directory(credential) === undefined)
    throw new Error("A different isolated Claude account is required");
  const source = await worker(expected);
  if ((await source.sessions.get({ sessionID })).outcome !== "failed") throw new Error("Only a failed Claude session can change accounts");
  const transcript = await source.sessions.export({ sessionID });
  if (transcript.info.id !== sessionID) throw new Error("Native session export changed identity");
  const target = await worker(credential);
  const imported = await target.sessions.import(transcript);
  if (imported.id !== sessionID) throw new Error("Native session import changed identity");
  accounts.move(sessionID, expected, credential);
}
