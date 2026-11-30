import type { ModuleView, PackView } from "./api";

export type RequirementState = "ok" | "disabled" | "missing";

export interface Requirement {
  id: string;
  state: RequirementState;
}

export interface IntegrationGroup {
  ext: ModuleView;
  bundled: PackView | undefined;
}

export interface ExtensionGroups {
  groups: IntegrationGroup[];
  installed: PackView[];
}

export function groupExtensions(integrations: readonly ModuleView[], packs: readonly PackView[]): ExtensionGroups {
  const byId = new Map(packs.map((pack) => [pack.id, pack]));
  const bundledIds = new Set<string>();
  const groups = integrations.map((ext) => {
    const bundled = ext.pack === null ? undefined : byId.get(ext.pack.id);
    if (bundled !== undefined) bundledIds.add(bundled.id);
    return { ext, bundled };
  });
  return { groups, installed: packs.filter((pack) => !bundledIds.has(pack.id)) };
}

export function requirementsOf(pack: PackView, integrations: readonly ModuleView[]): Requirement[] {
  const states = new Map(integrations.map((ext) => [ext.id, ext.status === "active"]));
  return pack.requires.integrations.map((id) => {
    const active = states.get(id);
    if (active === undefined) return { id, state: "missing" };
    return { id, state: active ? "ok" : "disabled" };
  });
}

export function isPackId(id: string): boolean {
  return id.includes("/");
}

export function anchorOf(id: string): string {
  return `extension-${id}`;
}

export function packText(pack: PackView): string {
  const provides = Object.entries(pack.provides).flatMap(([kind, names]) => names.map((name) => `${kind}: ${name}`));
  return [pack.id, pack.description, ...provides, ...pack.warnings, ...pack.problems].join("\n");
}

export function packMatches(pack: PackView, text: string): boolean {
  return packText(pack).toLowerCase().includes(text.trim().toLowerCase());
}
