import { createInterface } from "node:readline/promises";
import { openSync } from "node:fs";
import { ReadStream, WriteStream } from "node:tty";
import type { Readable, Writable } from "node:stream";
import { jsonMode } from "./output.js";

export interface ApprovalTerminal {
  available: boolean;
  ask(message: string, signal: AbortSignal): Promise<string>;
}

export interface ApprovalStreams {
  available: boolean;
  openInput(): Readable;
  openOutput(): Writable;
}

function localTerminal(): ApprovalTerminal {
  return approvalTerminal({
    available: process.stderr.isTTY === true,
    openInput: () => new ReadStream(openSync("/dev/tty", "r")),
    openOutput: () => new WriteStream(openSync("/dev/tty", "w")),
  });
}

export function approvalTerminal(streams: ApprovalStreams): ApprovalTerminal {
  return { available: streams.available, ask: (message, signal) => askOnTerminal(message, signal, streams) };
}

async function askOnTerminal(message: string, signal: AbortSignal, streams: ApprovalStreams): Promise<string> {
  const input = streams.openInput();
  let output: Writable | undefined;
  try {
    output = streams.openOutput();
    const terminal = createInterface({ input, output, terminal: true });
    try {
      return await terminal.question(message, { signal });
    } finally {
      terminal.close();
    }
  } finally {
    input.destroy();
    output?.destroy();
  }
}

function approvalHash(request: unknown): string | undefined {
  if (typeof request !== "object" || request === null || !("requestHash" in request)) return;
  if (typeof request.requestHash !== "string" || !/^[a-f0-9]{64}$/.test(request.requestHash)) return;
  return request.requestHash;
}

export async function approveInTerminal(request: unknown, terminal: ApprovalTerminal = localTerminal()): Promise<boolean> {
  const hash = approvalHash(request);
  if (hash === undefined || jsonMode() || !terminal.available) return false;
  const summary = JSON.stringify(request);
  const phrase = `approve ${hash}`;
  try {
    const answer = await terminal.ask(
      `Review this exact local operation:\n${summary}\nType "${phrase}" to authorize it, or anything else to decline:\n`,
      AbortSignal.timeout(60_000),
    );
    return answer.trim() === phrase;
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return false;
    throw error;
  }
}
