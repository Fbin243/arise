import type { Normalized, Raw } from "./normalize-support.js";

const MIGRATE_HINT = "run `arise migrate-config` to rewrite it";

function rec(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function foldAgentTools(raw: Raw): Normalized {
  const notes: string[] = [];
  let value = raw;
  const runtimeOptions = rec(value["runtimeOptions"]) ? value["runtimeOptions"] : {};
  const opencode = rec(runtimeOptions["opencode"]) ? runtimeOptions["opencode"] : {};
  if (!("tools" in value) && !("tools" in opencode)) return { raw: value, notes };
  let tools: unknown = "tools" in value ? value["tools"] : opencode["tools"];
  if ("tools" in value) {
    const { tools: top, ...rest } = value;
    tools = top;
    value = rest;
    notes.push(`tools is deprecated, use runtimeOptions.opencode.tools (${MIGRATE_HINT})`);
  }
  if (Array.isArray(tools)) {
    tools = Object.fromEntries(tools.filter((id): id is string => typeof id === "string").map((id) => [id, true]));
    notes.push(`runtimeOptions.opencode.tools as an array is deprecated, use a map like { bash: false } (${MIGRATE_HINT})`);
  }
  return {
    raw: { ...value, runtimeOptions: { ...runtimeOptions, opencode: { ...opencode, ...(tools === undefined ? {} : { tools }) } } },
    notes,
  };
}
