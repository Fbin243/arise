import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { withTx } from "./uow.js";

export class SemaphoresRepo {
  constructor(private readonly db: Db) {}

  held(key: string, now: number): number {
    this.expire(key, now);
    const row = this.db.get(
      this.db.qb
        .selectFrom("semaphore_holds")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("key", "=", key),
    );
    return Number(row?.n ?? 0);
  }

  acquire(input: { key: string; holder: string; limit: number; now: number; until?: number | null }): string | undefined {
    const until = input.until ?? null;
    return withTx(this.db, () => {
      this.expire(input.key, input.now);
      this.db.run(this.db.qb.deleteFrom("semaphore_holds").where("key", "=", input.key).where("holder", "=", input.holder));
      if (this.held(input.key, input.now) >= input.limit) return;
      const id = randomUUID();
      this.db.run(this.db.qb.insertInto("semaphore_holds").values({ id, key: input.key, holder: input.holder, until }));
      return id;
    });
  }

  renew(token: string, until: number): boolean {
    return this.db.run(this.db.qb.updateTable("semaphore_holds").set({ until }).where("id", "=", token)) > 0;
  }

  release(token: string): void {
    this.db.run(this.db.qb.deleteFrom("semaphore_holds").where("id", "=", token));
  }

  releaseHolder(holder: string): void {
    this.db.run(this.db.qb.deleteFrom("semaphore_holds").where("holder", "=", holder));
  }

  releaseHolderPrefix(prefix: string): void {
    this.db.run(this.db.qb.deleteFrom("semaphore_holds").where("holder", "like", `${prefix}%`));
  }

  expire(key: string, now: number): void {
    this.db.run(this.db.qb.deleteFrom("semaphore_holds").where("key", "=", key).where("until", "is not", null).where("until", "<", now));
  }
}
