import type { CompiledTrigger } from "./api";
import { asRecord, asString } from "./json";
import type { Tab } from "./router";

export const ORIGIN_FILTERS = ["all", "cron", "webhook", "watcher"] as const;
export type OriginFilter = (typeof ORIGIN_FILTERS)[number];

export function thenUses(action: unknown): string {
  if (Array.isArray(action)) {
    const names = action.map((item) => asString(asRecord(item)["uses"])).filter((name) => name !== "");
    return names.join(", ");
  }
  const record = asRecord(action);
  const uses = asString(record["uses"]);
  return uses === "" ? asString(record["stage"]) : uses;
}

export function isDerived(row: CompiledTrigger): boolean {
  return row.origin !== "managed";
}

const texts = new WeakMap<CompiledTrigger, string>();

export function derivedText(row: CompiledTrigger): string {
  const cached = texts.get(row);
  if (cached !== undefined) return cached;
  const text = [row.id, row.origin, row.owner ?? "", row.when.join(" "), thenUses(row.action)].join("\n");
  texts.set(row, text);
  return text;
}

export function filterDerived(rows: readonly CompiledTrigger[], query: string, origin: OriginFilter): CompiledTrigger[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");
  return rows.filter((row) => {
    if (origin !== "all" && row.origin !== origin) return false;
    if (terms.length === 0) return true;
    const haystack = derivedText(row).toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export interface EditTarget {
  tab: Tab;
  id: string;
  label: string;
}

export function editTarget(row: CompiledTrigger): EditTarget | null {
  if (row.owner === null) return null;
  if (row.origin === "cron") return { tab: "cron", id: row.owner, label: `Cron › ${row.owner}` };
  if (row.origin === "webhook") return { tab: "webhooks", id: row.owner, label: `Webhooks › ${row.owner}` };
  if (row.origin === "watcher") return { tab: "cron", id: row.owner, label: `Watchers › ${row.owner}` };
  return null;
}
