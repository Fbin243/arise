import type { Db } from "./db.js";

export function withTx<T>(db: Db, fn: () => T): T {
  return db.raw.transaction(fn)();
}
