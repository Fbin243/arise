import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { fsyncPath } from "./fsio.js";
import { assertStoppedOwner } from "./owner-proof.js";

const Marker = z.strictObject({
  protocol: z.literal(2),
  database: z.strictObject({ dev: z.string(), ino: z.string() }),
});
const Legacy = z.strictObject({
  pid: z.number().int().positive(),
  startId: z.string().min(1),
  token: z.string().min(1),
  operation: z.string().min(1),
});

export interface MarkerIo {
  write: typeof writeFileSync;
  sync: (fd: number) => void;
  truncate: typeof ftruncateSync;
  close: (fd: number) => void;
  syncParent: (path: string) => void;
}

export const markerIo: MarkerIo = {
  write: writeFileSync,
  sync: fsyncSync,
  truncate: ftruncateSync,
  close: closeSync,
  syncParent: fsyncPath,
};

function open(path: string): { fd: number; created: boolean } {
  try {
    return { fd: openSync(path, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_CREAT | constants.O_EXCL, 0o600), created: true };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    return { fd: openSync(path, constants.O_RDWR | constants.O_NOFOLLOW), created: false };
  }
}

function proveLegacy(bytes: string, operation: string, recover: boolean): void {
  if (!recover) throw new Error("legacy acquisition gate requires explicit recovery");
  const owner = Legacy.parse(JSON.parse(bytes));
  if (owner.operation !== operation) throw new Error("another operation owns the acquisition gate");
  assertStoppedOwner(owner);
}

interface Input {
  path: string;
  operation: string;
  recover: boolean;
}

function privateFile(fd: number): BigIntStats {
  const owned = fstatSync(fd, { bigint: true });
  if (
    !owned.isFile() ||
    owned.nlink !== 1n ||
    owned.uid !== BigInt(process.getuid?.() ?? -1) ||
    (owned.mode & 0o777n) !== 0o600n ||
    owned.size > 4096n
  )
    throw new Error("acquisition marker must be a bounded private owned regular file");
  return owned;
}

function verifyCurrent(fd: number, size: bigint, marker: z.infer<typeof Marker>, input: Input): boolean {
  const buffer = Buffer.alloc(Number(size));
  if (readSync(fd, buffer, 0, buffer.length, 0) !== buffer.length) throw new Error("acquisition gate read was incomplete");
  const bytes = buffer.toString();
  const current = Marker.safeParse(JSON.parse(bytes));
  if (!current.success) {
    proveLegacy(bytes, input.operation, input.recover);
    return false;
  }
  if (current.data.database.dev !== marker.database.dev || current.data.database.ino !== marker.database.ino)
    throw new Error("acquisition mutex database was replaced");
  return true;
}

function sameFile(path: string, owned: BigIntStats): void {
  const current = lstatSync(path, { bigint: true });
  if (current.dev !== owned.dev || current.ino !== owned.ino) throw new Error("acquisition marker changed during publication");
}

export function publishMarker(input: Input, io: MarkerIo = markerIo): void {
  const database = lstatSync(`${input.path}.sqlite`, { bigint: true });
  const marker: z.infer<typeof Marker> = { protocol: 2, database: { dev: String(database.dev), ino: String(database.ino) } };
  const { fd, created } = open(input.path);
  let failure: { error: unknown } | undefined;
  try {
    const owned = privateFile(fd);
    const valid = !created && verifyCurrent(fd, owned.size, marker, input);
    sameFile(input.path, owned);
    if (!valid) {
      const bytes = JSON.stringify(marker);
      io.write(fd, bytes);
      io.truncate(fd, Buffer.byteLength(bytes));
    }
    io.sync(fd);
    io.syncParent(dirname(input.path));
  } catch (error) {
    failure = { error };
  }
  try {
    io.close(fd);
  } catch (error) {
    if (failure !== undefined) throw new AggregateError([failure.error, error], "marker publication and close failed");
    throw error;
  }
  if (failure !== undefined) throw failure.error;
}
