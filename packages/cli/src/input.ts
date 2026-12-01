import { createReadStream } from "node:fs";
import { CliError } from "./output.js";

export function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CliError("INVALID_INPUT", "Expected a JSON object");
  }
  return Object.fromEntries(Object.entries(value));
}

export function parseInputObject(text: string): Record<string, unknown> {
  try {
    if (new TextEncoder().encode(text).byteLength > 262_144) throw new CliError("INVALID_INPUT", "Input exceeds 262144 bytes");
    const parsed: unknown = JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new CliError("INVALID_INPUT", "JSON numbers must be finite");
      return value;
    });
    return objectValue(parsed);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("INVALID_INPUT", "Cannot read input as a JSON object");
  }
}

export async function readInput(path: string): Promise<Record<string, unknown>> {
  if (path === "-" && process.stdin.isTTY) throw new CliError("PRIVATE_INPUT_REQUIRED", "Redirect JSON into private stdin");
  const stream = path === "-" ? process.stdin : createReadStream(path);
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const piece of stream) {
      const chunk: unknown = piece;
      if (!(chunk instanceof Uint8Array)) throw new CliError("INVALID_INPUT", "Expected UTF-8 JSON bytes");
      size += chunk.byteLength;
      if (size > 262_144) throw new CliError("INVALID_INPUT", "Input exceeds 262144 bytes");
      chunks.push(chunk);
    }
    return parseInputObject(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("INVALID_INPUT", "Cannot read input as a JSON object");
  } finally {
    if (path !== "-") stream.destroy();
  }
}

export async function privateStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new CliError("PRIVATE_INPUT_REQUIRED", "Provide private redirected stdin, not a literal command argument");
  const value = (await new Response(process.stdin).text()).trim();
  if (value.length === 0) throw new CliError("PRIVATE_INPUT_REQUIRED", "Private stdin is empty");
  return value;
}
