import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";

export interface RepoRow {
  id: string;
  path: string;
  name: string;
}

export class ReposRepo {
  constructor(private readonly db: Db) {}

  add(path: string, name: string): string {
    const existing = this.db.get(this.db.qb.selectFrom("repos").select("id").where("path", "=", path));
    if (existing) return existing.id;
    const id = randomUUID();
    this.db.run(this.db.qb.insertInto("repos").values({ id, path, name, created_at: Date.now() }));
    return id;
  }

  get(id: string): RepoRow | undefined {
    return this.db.get(this.db.qb.selectFrom("repos").select(["id", "path", "name"]).where("id", "=", id));
  }

  must(id: string | null): RepoRow {
    if (id === null) throw new Error("quest has no repository");
    const row = this.get(id);
    if (!row) throw new Error(`repo not found: ${id}`);
    return row;
  }

  all(): RepoRow[] {
    return this.db.all(this.db.qb.selectFrom("repos").select(["id", "path", "name"]).orderBy("name"));
  }
}
