import { createContext } from "react";

export interface ConfigDraft {
  readonly baseline: string;
  readonly revision: string;
  readonly value: string;
  readonly conflictRevision?: string;
}

export class ConfigDraftStore {
  private draft: ConfigDraft | null = null;
  private readonly listeners = new Set<() => void>();

  snapshot = () => this.draft;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  set(draft: ConfigDraft | null) {
    if (draft === this.draft) return;
    this.draft = draft;
    for (const listener of this.listeners) listener();
  }

  clear(draft: ConfigDraft) {
    if (this.draft === draft) this.set(null);
  }

  conflict(draft: ConfigDraft, conflictRevision: string) {
    if (this.draft === draft) this.set({ ...draft, conflictRevision });
  }
}

export const ConfigDraftContext = createContext<ConfigDraftStore | null>(null);
