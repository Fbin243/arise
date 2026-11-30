import type { GuardrailItem } from "./api";

export const GUARDRAIL_TEMPLATE = "description: What this guardrail checks\non: [afterAgent]\nrun: scripts/guardrail.py\n";

export function guardrailKey(item: GuardrailItem): string {
  return `${item.origin}|${item.id}`;
}

export function guardrailText(item: GuardrailItem): string {
  return [item.id, item.origin, item.on.join(" "), item.run, item.description, item.enabled ? "enabled" : "disabled", ...item.problems].join("\n");
}

export function guardrailStatus(item: GuardrailItem): string {
  if (item.problems.length > 0) return "invalid";
  if (item.shadowedBy !== null) return `overridden by ${item.shadowedBy}`;
  return item.enabled ? "ok" : "disabled";
}

export function isEditable(item: GuardrailItem): boolean {
  return item.origin === "project" || item.origin === "user";
}

export function filterGuardrails(items: readonly GuardrailItem[], query: string): GuardrailItem[] {
  const terms = query.toLowerCase().split(/\s+/).filter((term) => term !== "");
  if (terms.length === 0) return [...items];
  return items.filter((item) => {
    const text = guardrailText(item).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
