import { lstatSync, readdirSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { installationControlNames, verifyInstallationControl } from "./control-files.js";

export const BACKUP_EXCLUDES: readonly string[] = [
  "backups",
  "runtime/assets",
  "state/upgrades",
  "state/ownership",
  "state/resources",
  "worktrees",
  "tmp",
  "state/home.lock",
  "state/home.lock.guard",
  "state/home.lock.guard.sqlite",
  "state/home.lock.guard.sqlite-journal",
  "state/home.lock.guard.sqlite-wal",
  "state/home.lock.guard.sqlite-shm",
  "state/upgrade.lock",
  "state/upgrade.lock.gate",
  "state/upgrade.lock.gate.sqlite",
  "state/upgrade.lock.gate.sqlite-journal",
  "state/upgrade.lock.gate.sqlite-wal",
  "state/upgrade.lock.gate.sqlite-shm",
  "state/daemon.pid",
  ...installationControlNames,
];

const MAX_ENTRIES = 2_000_000;

const ESSENTIAL_FILES = ["arise.db", "arise.db-wal", "arise.db-shm", "config.yaml", ".env", "STOP", "packs.lock"];
const ESSENTIAL_DIRS = [
  "state",
  "agents",
  "skills",
  "skillfiles",
  "tools",
  "mcps",
  "pipelines",
  "cron",
  "webhooks",
  "channels",
  "triggers",
  "watchers",
  "actions",
  "events",
  "guardrails",
  "scripts",
  "packs",
  "quests",
];

export interface IncludedFile {
  rel: string;
  size: number;
  mode: number;
}

export interface HomeInventory {
  dirs: string[];
  files: IncludedFile[];
  symlinks: { rel: string; target: string }[];
  bytes: number;
  truncated: boolean;
}

export function excluded(rel: string, schema: 1 | 2 = 2): boolean {
  if (installationControlNames.includes(basename(rel)) || BACKUP_EXCLUDES.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`)))
    return true;
  if (schema === 1) return false;
  if (rel === "cron/output" || rel.startsWith("cron/output/")) return true;
  return !ESSENTIAL_FILES.includes(rel) && !ESSENTIAL_DIRS.some((root) => rel === root || rel.startsWith(`${root}/`));
}

function visit(root: string, rel: string, inventory: HomeInventory, schema: 1 | 2): void {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (installationControlNames.includes(entry.name)) verifyInstallationControl(join(root, child));
    if (excluded(child, schema)) continue;
    if (inventory.dirs.length + inventory.files.length + inventory.symlinks.length >= MAX_ENTRIES) {
      inventory.truncated = true;
      return;
    }
    const stat = lstatSync(join(root, child));
    if (stat.isSymbolicLink()) inventory.symlinks.push({ rel: child, target: readlinkSync(join(root, child)) });
    else if (stat.isDirectory()) {
      inventory.dirs.push(child);
      visit(root, child, inventory, schema);
    } else if (stat.isFile()) {
      inventory.files.push({ rel: child, size: stat.size, mode: stat.mode & 0o777 });
      inventory.bytes += stat.size;
    }
  }
}

export function inventoryHome(home: string, schema: 1 | 2 = 2): HomeInventory {
  const inventory: HomeInventory = { dirs: [], files: [], symlinks: [], bytes: 0, truncated: false };
  visit(home, "", inventory, schema);
  return inventory;
}
