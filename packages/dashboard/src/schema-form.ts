import type { FieldSpec } from "./fields";
import { asRecord, asString, asStrings, isRecord, type Json } from "./json";

function labelOf(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
}

function typeOf(node: Json): string {
  const raw = node["type"];
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return asStrings(raw).find((t) => t !== "null") ?? "";
  return "";
}

function hintOf(node: Json): string | undefined {
  const description = asString(node["description"]);
  return description === "" ? undefined : description;
}

function placeholderOf(node: Json): string | undefined {
  const fallback = node["default"];
  if (fallback === undefined || isRecord(fallback)) return undefined;
  return Array.isArray(fallback) ? fallback.join(", ") : String(fallback);
}

function leaf(path: string, node: Json): FieldSpec {
  const base = { key: path, label: labelOf(path.split(".").at(-1) ?? path), hint: hintOf(node), placeholder: placeholderOf(node) };
  const options = asStrings(node["enum"]);
  if (options.length > 0) return { ...base, kind: "select", options };
  switch (typeOf(node)) {
    case "boolean":
      return { ...base, kind: "bool" };
    case "integer":
    case "number":
      return { ...base, kind: "number" };
    case "string":
      return { ...base, kind: "text" };
    case "array":
      return asString(asRecord(node["items"])["type"]) === "string" ? { ...base, kind: "list" } : { ...base, kind: "json", mono: true };
    default:
      return { ...base, kind: "json", mono: true };
  }
}

function walk(node: Json, prefix: string): FieldSpec[] {
  const props = asRecord(node["properties"]);
  const out: FieldSpec[] = [];
  for (const [key, child] of Object.entries(props)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    const childNode = asRecord(child);
    const hasProps = isRecord(childNode["properties"]) && Object.keys(childNode["properties"]).length > 0;
    if (typeOf(childNode) === "object" && hasProps) out.push(...walk(childNode, path));
    else out.push(leaf(path, childNode));
  }
  return out;
}

export function schemaFields(schema: unknown): FieldSpec[] {
  return walk(asRecord(schema), "");
}

export function fieldGroup(key: string): string {
  const at = key.indexOf(".");
  return at < 0 ? "general" : key.slice(0, at);
}

export function groupFields(fields: FieldSpec[]): [string, FieldSpec[]][] {
  const groups = new Map<string, FieldSpec[]>();
  for (const f of fields) {
    const name = fieldGroup(f.key);
    groups.set(name, [...(groups.get(name) ?? []), f]);
  }
  return [...groups.entries()];
}
