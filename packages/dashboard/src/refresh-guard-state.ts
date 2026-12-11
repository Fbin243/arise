import type { Query, QueryClient } from "@tanstack/react-query";

interface Edit {
  dirty: boolean;
  saving: boolean;
  discard: () => void;
  reloadRequired?: boolean;
}

const guards = new WeakMap<QueryClient, Map<Query, Set<RefreshGuard>>>();

export function blockedRefresh(client: QueryClient, query: Query): boolean {
  let blocked = false;
  for (const guard of guards.get(client)?.get(query) ?? []) {
    if (guard.protects) {
      blocked = true;
      guard.defer(query);
    }
  }
  return blocked;
}

export class RefreshGuard {
  private readonly queries = new Map<Query, number>();
  private readonly changes = new Set<Query>();
  private readonly edits = new Map<symbol, Edit>();
  private readonly listeners = new Set<() => void>();
  private focused = false;
  private revision = 0;

  constructor(private readonly client: QueryClient) {}

  get pending(): boolean { return this.changes.size > 0; }
  get dirty(): boolean { return [...this.edits.values()].some((edit) => edit.dirty); }
  get saving(): boolean { return [...this.edits.values()].some((edit) => edit.saving); }
  get reloadRequired(): boolean { return [...this.edits.values()].some((edit) => edit.reloadRequired); }
  get protects(): boolean { return this.focused || this.dirty || this.saving || this.pending; }
  get held(): boolean { return this.focused || this.dirty || this.saving; }

  snapshot = (): number => this.revision;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  attach(query: Query): () => void {
    const byQuery = guards.get(this.client) ?? new Map<Query, Set<RefreshGuard>>();
    const owners = byQuery.get(query) ?? new Set<RefreshGuard>();
    guards.set(this.client, byQuery);
    byQuery.set(query, owners);
    owners.add(this);
    this.queries.set(query, (this.queries.get(query) ?? 0) + 1);
    if (this.protects) this.capture(query);
    return () => {
      const remaining = (this.queries.get(query) ?? 1) - 1;
      if (remaining > 0) {
        this.queries.set(query, remaining);
        return;
      }
      this.queries.delete(query);
      owners.delete(this);
      if (owners.size === 0) byQuery.delete(query);
      if (this.changes.delete(query)) this.notify();
    };
  }

  focus(focused: boolean): void {
    this.focused = focused;
    if (focused) this.captureReads();
    else this.apply();
  }

  edit(id: symbol, edit: Edit | null): void {
    const before = this.protects;
    const dirty = this.dirty;
    const saving = this.saving;
    const reloadRequired = this.reloadRequired;
    if (edit === null) this.edits.delete(id);
    else this.edits.set(id, edit);
    if (!before && this.protects) this.captureReads();
    if (reloadRequired !== this.reloadRequired || ((this.pending || reloadRequired) && (dirty !== this.dirty || saving !== this.saving))) {
      this.notify();
    }
    this.apply();
  }

  defer(query: Query): void {
    if (this.changes.has(query)) return;
    this.changes.add(query);
    if (this.changes.size === 1) this.notify();
  }

  reload(discard: boolean): void {
    if (this.saving || (this.dirty && !discard)) return;
    const changes = new Set(this.reloadRequired ? this.queries.keys() : this.changes);
    if (discard) for (const edit of this.edits.values()) if (edit.dirty) edit.discard();
    this.changes.clear();
    this.notify();
    void this.client.refetchQueries({ predicate: (query) => changes.has(query), type: "active" }, { cancelRefetch: false });
  }

  private apply(): void {
    if (this.pending && !this.held) this.reload(false);
  }

  private captureReads(): void {
    for (const query of this.queries.keys()) this.capture(query);
  }

  private capture(query: Query): void {
    if (query.state.data === undefined || query.state.fetchStatus !== "fetching") return;
    this.defer(query);
    void this.client.cancelQueries({ predicate: (candidate) => candidate === query });
  }

  private notify(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
}
