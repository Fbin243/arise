import type { ApiClient } from "@arise/client";
import { CliError } from "./output.js";
import { objectValue } from "./input.js";

type RequestBody = Parameters<ApiClient["api"]["requests"]["$post"]>[0]["json"];

function optionalString(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) throw new CliError("INVALID_INPUT", `${key} must be a nonempty string`);
  return value;
}

function stringMap(value: unknown, key: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const entries = Object.entries(objectValue(value)).map(([name, item]) => {
    if (typeof item !== "string") throw new CliError("INVALID_INPUT", `${key} values must be strings`);
    return [name, item];
  });
  return Object.fromEntries(entries);
}

export function requestInput(value: Record<string, unknown>): RequestBody {
  const allowed = new Set([
    "text",
    "source",
    "channel",
    "repo",
    "labels",
    "actor",
    "pipeline",
    "mode",
    "facts",
    "body",
    "headers",
    "query",
    "key",
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new CliError("INVALID_INPUT", "Unknown request field");
  const text = optionalString(value["text"], "text");
  if (text === undefined) throw new CliError("INVALID_INPUT", "text is required");
  const source = optionalString(value["source"], "source") ?? "cli";
  const mode = value["mode"];
  if (mode !== undefined && mode !== "interactive" && mode !== "autonomous") throw new CliError("INVALID_INPUT", "Invalid mode");
  return {
    text,
    source,
    ...optionalFields(value),
    ...(mode === undefined ? {} : { mode }),
    ...(value["facts"] === undefined ? {} : { facts: objectValue(value["facts"]) }),
    ...(value["body"] === undefined ? {} : { body: value["body"] }),
  };
}

function optionalFields(value: Record<string, unknown>) {
  const result: Omit<RequestBody, "text" | "source"> = {};
  for (const key of ["channel", "repo", "actor", "pipeline", "key"] as const) {
    const field = optionalString(value[key], key);
    if (field !== undefined) result[key] = field;
  }
  for (const key of ["labels", "headers", "query"] as const) {
    const field = stringMap(value[key], key);
    if (field !== undefined) result[key] = field;
  }
  return result;
}
