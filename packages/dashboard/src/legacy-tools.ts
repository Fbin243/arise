import type { EntryView } from "./api";
import { asRecord, asString, asStrings } from "./json";

export interface LegacyTool {
  id: string;
  pattern: string | null;
  placeholders: boolean;
}

export function enabledToolIds(agent: Record<string, unknown>): string[] {
  const options = asRecord(asRecord(agent["runtimeOptions"])["opencode"]);
  return Object.entries(asRecord(options["tools"]))
    .filter(([, enabled]) => enabled === true)
    .map(([id]) => id);
}

export function legacyTools(agent: Record<string, unknown>, tools: readonly EntryView[]): LegacyTool[] {
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  const out: LegacyTool[] = [];
  for (const id of enabledToolIds(agent)) {
    const tool = byId.get(id);
    if (tool === undefined) continue;
    const args = asStrings(tool.value["args"]);
    const pattern = [asString(tool.value["command"]), ...args, "*"].join(" ");
    const placeholders = args.some((arg) => arg.includes("{{"));
    out.push({ id, pattern: placeholders ? null : pattern, placeholders });
  }
  return out;
}
