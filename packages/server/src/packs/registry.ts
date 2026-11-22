import type { Entry, Registry } from "@arise/core";

export interface PackOrigin {
  origin: string;
  pack: string;
  short: string;
}

export type PackEntry<T> = Entry<T> & PackOrigin;

export class AliasRegistry<T> extends Map<string, Entry<T>> {
  constructor(
    entries: Iterable<readonly [string, Entry<T>]>,
    readonly aliases: ReadonlyMap<string, string>,
  ) {
    super(entries);
  }

  override get(key: string): Entry<T> | undefined {
    const own = super.get(key);
    if (own !== undefined) return own;
    const full = this.aliases.get(key);
    return full === undefined ? undefined : super.get(full);
  }

  override has(key: string): boolean {
    return super.has(key) || this.aliases.has(key);
  }
}

export function originOf(entry: Entry<unknown>): PackOrigin | undefined {
  const { origin, pack, short } = entry as Partial<PackOrigin>;
  return typeof origin === "string" && typeof pack === "string" && typeof short === "string" ? { origin, pack, short } : undefined;
}

export function aliasesOf<T>(registry: Registry<T>): ReadonlyMap<string, string> {
  return registry instanceof AliasRegistry ? registry.aliases : new Map();
}
