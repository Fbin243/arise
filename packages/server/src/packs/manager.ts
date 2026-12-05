import { existsSync } from "node:fs";
import { type KnownPack, resolveDependencies } from "./deps.js";
import { diffPacks } from "./diff.js";
import type { LockEntry } from "./lock.js";
import { parseSpec } from "./spec.js";
import { type PlannedPack, type StageContext, discardPlanned, stagePack, tokenOf } from "./stage.js";
import { type PackScope, activate, installDir, installedPacks, readScopeLock, removePack, stagingDir, verifyScope } from "./store.js";
import type { IntegrationStates } from "./integration-check.js";
import type { SourceOptions } from "./source.js";
import type { InspectContext } from "./trust.js";
import { PackError, hashTree } from "./tree.js";
import { updateTarget } from "./update.js";

export interface ManagerOptions {
  source: Omit<SourceOptions, "staging">;
  inspect: InspectContext;
  cwd: string;
  now?: () => number;
}

export type Intent = "add" | "update" | "restore";

export interface Inspection {
  token: string;
  scope: PackScope;
  intent: Intent;
  packs: PlannedPack[];
  problems: string[];
  createdAt: number;
}

export interface OutdatedItem {
  id: string;
  scope: PackScope["kind"];
  current: string;
  latest: string | null;
  newer: boolean;
  note: string | undefined;
}

const TTL_MS = 30 * 60 * 1000;

function known(scopes: readonly PackScope[]): KnownPack[] {
  const out = new Map<string, KnownPack>();
  for (const scope of scopes) {
    for (const pack of installedPacks(scope)) out.set(pack.id, { id: pack.id, version: pack.version, manifest: pack.manifest });
  }
  return [...out.values()];
}

function entryOf(pack: PlannedPack, existing: LockEntry | undefined): LockEntry {
  return {
    version: pack.version,
    source: pack.source,
    commit: pack.commit,
    hash: pack.hash,
    dependencies: pack.dependencies,
    explicit: pack.explicit || existing?.explicit === true,
  };
}

function classify(scope: PackScope, pack: PlannedPack): void {
  const existing = readScopeLock(scope).packs[pack.id];
  if (existing === undefined) return;
  pack.previous = existing.version;
  const dir = installDir(scope, pack.id, existing.version);
  if (existing.version === pack.version && existing.hash === pack.hash && existsSync(dir)) {
    pack.status = "unchanged";
    return;
  }
  pack.status = existing.version === pack.version ? "reinstall" : "update";
  if (existsSync(dir)) pack.changes = diffPacks(dir, pack.stage);
}

export class PackManager {
  private readonly pending = new Map<string, Inspection>();

  constructor(private readonly o: ManagerOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private ctx(scope: PackScope): StageContext {
    return { source: { ...this.o.source, staging: stagingDir(scope) }, inspect: this.o.inspect };
  }

  private sweep(): void {
    for (const [token, found] of [...this.pending]) {
      if (this.now() - found.createdAt > TTL_MS) this.cancel(token);
    }
  }

  private async plan(scope: PackScope, intent: Intent, root: PlannedPack, others: readonly PackScope[]): Promise<Inspection> {
    this.sweep();
    const ctx = this.ctx(scope);
    const installed = known([...others, scope]);
    const deps = await resolveDependencies({ root, installed, ctx, cwd: this.o.cwd }).catch((error: unknown) => {
      discardPlanned([root]);
      throw error;
    });
    const packs = [...deps.extra, root];
    for (const pack of packs) {
      pack.dependencies = Object.fromEntries(Object.keys(pack.manifest.requires.packs).map((id) => [id, deps.versions[id] ?? ""]));
      classify(scope, pack);
    }
    return this.register({ scope, intent, packs });
  }

  private register(input: { scope: PackScope; intent: Intent; packs: PlannedPack[] }): Inspection {
    const token = tokenOf(input.scope.kind, input.packs);
    const previous = this.pending.get(token);
    if (previous !== undefined) this.cancel(token);
    const problems = input.packs.flatMap((pack) => pack.report.problems.map((problem) => `${pack.id}: ${problem}`));
    const inspection: Inspection = { ...input, token, problems, createdAt: this.now() };
    this.pending.set(token, inspection);
    return inspection;
  }

  async inspectAdd(scope: PackScope, text: string, others: readonly PackScope[] = []): Promise<Inspection> {
    const root = await stagePack(parseSpec(text, this.o.cwd), this.ctx(scope));
    return this.plan(scope, "add", root, others);
  }

  async inspectUpdate(scope: PackScope, id: string, others: readonly PackScope[] = []): Promise<Inspection> {
    const entry = readScopeLock(scope).packs[id];
    if (entry === undefined) throw new PackError(`${id} is not installed in the ${scope.kind} scope`);
    const ctx = this.ctx(scope);
    const target = await updateTarget(entry, ctx, this.o.cwd);
    if (!target.newer && !target.recheck) throw new PackError(`${id} is up to date${target.note === undefined ? "" : ` (${target.note})`}`);
    const root = await stagePack(target.spec, ctx, target.pin);
    if (root.id !== id) {
      discardPlanned([root]);
      throw new PackError(`the source now provides ${root.id}, not ${id}`);
    }
    root.explicit = entry.explicit;
    const inspection = await this.plan(scope, "update", root, others);
    if (inspection.packs.every((pack) => pack.status === "unchanged")) {
      this.cancel(inspection.token);
      throw new PackError(`${id} is up to date`);
    }
    return inspection;
  }

  async inspectRestore(scope: PackScope): Promise<Inspection | undefined> {
    this.sweep();
    const lock = readScopeLock(scope);
    const ctx = this.ctx(scope);
    const staged: PlannedPack[] = [];
    try {
      for (const [id, entry] of Object.entries(lock.packs)) {
        const dir = installDir(scope, id, entry.version);
        if (existsSync(dir) && hashTree(dir) === entry.hash) continue;
        const spec = parseSpec(entry.source, this.o.cwd);
        const pack = await stagePack(spec, ctx, entry.commit);
        staged.push(pack);
        if (pack.hash !== entry.hash || pack.id !== id || pack.version !== entry.version) {
          throw new PackError(
            `${id}@${entry.version}: the source no longer matches the lock (content ${pack.hash} vs locked ${entry.hash})`,
          );
        }
        pack.explicit = entry.explicit;
        pack.dependencies = entry.dependencies;
        pack.status = "new";
      }
    } catch (error) {
      discardPlanned(staged);
      throw error;
    }
    return staged.length === 0 ? undefined : this.register({ scope, intent: "restore", packs: staged });
  }

  async outdated(scope: PackScope): Promise<OutdatedItem[]> {
    const ctx = this.ctx(scope);
    const out: OutdatedItem[] = [];
    for (const [id, entry] of Object.entries(readScopeLock(scope).packs)) {
      const target = await updateTarget(entry, ctx, this.o.cwd);
      let { newer, latest } = target;
      if (target.recheck) {
        const probe = await stagePack(target.spec, ctx);
        newer = probe.hash !== entry.hash;
        latest = newer ? probe.version : null;
        discardPlanned([probe]);
      }
      out.push({ id, scope: scope.kind, current: entry.version, latest, newer, note: target.note });
    }
    return out;
  }

  get(token: string): Inspection | undefined {
    this.sweep();
    return this.pending.get(token);
  }

  confirm(token: string, confirmation: string): string[] {
    this.sweep();
    const found = this.pending.get(token);
    if (found === undefined) throw new PackError("this inspection has expired or was already used; inspect again");
    if (confirmation !== token) throw new PackError("confirmation does not match the inspected content");
    if (found.problems.length > 0) throw new PackError(`blocked:\n${found.problems.map((p) => `- ${p}`).join("\n")}`);
    const lock = readScopeLock(found.scope);
    const todo = found.packs.filter((pack) => pack.status !== "unchanged");
    activate(
      found.scope,
      todo.map((pack) => ({
        id: pack.id,
        version: pack.version,
        stage: pack.stage,
        hash: pack.hash,
        entry: entryOf(pack, lock.packs[pack.id]),
      })),
    );
    discardPlanned(found.packs);
    this.pending.delete(token);
    return found.packs.map((pack) => `${pack.id}@${pack.version}`);
  }

  cancel(token: string): void {
    const found = this.pending.get(token);
    if (found === undefined) return;
    discardPlanned(found.packs);
    this.pending.delete(token);
  }

  remove(scope: PackScope, id: string, force = false, projectScopes: readonly PackScope[] = []): string[] {
    return removePack(scope, id, { force, projectScopes });
  }

  verify(scope: PackScope, states?: IntegrationStates) {
    return verifyScope(scope, states);
  }

  list(scope: PackScope) {
    return installedPacks(scope);
  }
}
