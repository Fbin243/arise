import { dlopen } from "bun:ffi";
import { closeSync, constants, fstatSync, openSync } from "node:fs";

const LOCK_EX = 2;
const LOCK_NB = 4;

function lock(descriptor: number): void {
  if (process.platform !== "darwin" && process.platform !== "linux") throw new Error("CLI policy locking requires macOS or Linux");
  const library = dlopen(process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    flock: { args: ["i32", "i32"], returns: "i32" },
  });
  try {
    if (library.symbols.flock(descriptor, LOCK_EX | LOCK_NB) !== 0)
      throw new Error("CLI policy is locked by another writer; retry the operation");
  } finally {
    library.close();
  }
}

export function withOwnerPolicyLock(file: string, run: () => void): void {
  const descriptor = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.nlink !== 1)
      throw new Error("CLI policy lock must be a private owner file");
    lock(descriptor);
    run();
  } finally {
    closeSync(descriptor);
  }
}
