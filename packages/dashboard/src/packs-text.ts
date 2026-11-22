export interface Permissions {
  network: readonly string[];
  workspace: string;
  repo: boolean;
  secrets: readonly string[];
}

export function listText(items: readonly string[]): string {
  return items.length === 0 ? "none" : items.join(", ");
}

export function permissionText(pack: { permissions: Permissions }): string {
  const p = pack.permissions;
  return `network ${listText(p.network)}; workspace ${p.workspace}; repo ${p.repo ? "yes" : "no"}; secrets ${listText(p.secrets)}`;
}
