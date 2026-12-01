import { type BigIntStats, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

export const installationControlNames = [
  ".arise-upgrade.lock",
  ".arise-upgrade.lock.gate",
  ".arise-upgrade.lock.gate.sqlite",
  ".arise-upgrade.lock.gate.sqlite-journal",
  ".arise-upgrade.lock.gate.sqlite-wal",
  ".arise-upgrade.lock.gate.sqlite-shm",
];

const Binding = z.strictObject({
  protocol: z.literal(2),
  database: z.strictObject({ dev: z.string(), ino: z.string() }),
});

function privateFile(path: string): BigIntStats {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.uid !== BigInt(process.getuid?.() ?? -1) ||
    (stat.mode & 0o777n) !== 0o600n ||
    stat.size > 1048576n
  )
    throw new Error("unrecognized reserved control file");
  return stat;
}

export function verifyInstallationControl(path: string): void {
  privateFile(path);
  const gate = join(dirname(path), ".arise-upgrade.lock.gate");
  if (privateFile(gate).size > 4096n) throw new Error("installation control marker is too large");
  const marker = Binding.parse(JSON.parse(readFileSync(gate, "utf8")));
  const database = privateFile(`${gate}.sqlite`);
  if (marker.database.dev !== String(database.dev) || marker.database.ino !== String(database.ino))
    throw new Error("installation control identity changed");
}

export function rejectManagedControlRoot(path: string): void {
  for (let parent = dirname(path); ; parent = dirname(parent)) {
    const owner = join(parent, ".arise-upgrade-owner");
    try {
      if (privateFile(owner).size > 4096n) throw new Error("managed ownership marker is too large");
      if (/^(stage|snapshot):/.test(readFileSync(owner, "utf8"))) throw new Error("mutex cannot live in a managed disposable tree");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    if (parent === dirname(parent)) return;
  }
}

export function assertNoControlFiles(root: string): void {
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (installationControlNames.includes(name) || /^upgrade\.lock\.gate(?:\.sqlite(?:-(?:journal|wal|shm))?)?$/.test(basename(path)))
      throw new Error("snapshot contains permanent control files and cannot be pruned");
    const stat = lstatSync(path);
    if (stat.isDirectory() && !stat.isSymbolicLink()) assertNoControlFiles(path);
  }
}
