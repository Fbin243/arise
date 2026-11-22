import { ModuleSet } from "@arise/core";
import type { LoadedPack } from "./discover.js";

export class BuiltinReferences extends ModuleSet {
  private readonly references = new Map<string, string>();

  constructor(base: ModuleSet, packs: readonly LoadedPack[]) {
    super(base.list);
    for (const module of base.active) {
      const pack = packs.find((candidate) => candidate.enabled && candidate.dir === module.dir);
      if (pack === undefined) continue;
      const ids = [
        ...(module.def?.actions ?? []).map((action) => action.id),
        ...(module.def?.watchers ?? []).map((watcher) => watcher.id),
        ...Object.keys(module.def?.webhooks ?? {}),
      ];
      for (const id of ids) this.references.set(`${pack.id}:${id}`, id);
    }
  }

  override action(id: string): ReturnType<ModuleSet["action"]> {
    return super.action(this.references.get(id) ?? id);
  }

  override watcher(id: string): ReturnType<ModuleSet["watcher"]> {
    return super.watcher(this.references.get(id) ?? id);
  }

  override provider(id: string): ReturnType<ModuleSet["provider"]> {
    return super.provider(this.references.get(id) ?? id);
  }

  override kindSets(): ReturnType<ModuleSet["kindSets"]> {
    const base = super.kindSets();
    const qualified = (ids: ReadonlySet<string>) =>
      new Set([...ids, ...[...this.references].filter(([, canonical]) => ids.has(canonical)).map(([id]) => id)]);
    return {
      ...base,
      actions: qualified(base.actions),
      watchers: qualified(base.watchers),
      providers: qualified(base.providers),
      actionOptions: (id, options, deferTemplates) => base.actionOptions(this.references.get(id) ?? id, options, deferTemplates),
      watcherOptions: (id, options, deferTemplates) => base.watcherOptions(this.references.get(id) ?? id, options, deferTemplates),
    };
  }
}
