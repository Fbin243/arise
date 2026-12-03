import { readdirSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { HOME_REGISTRY_DIRECTORIES, isRegistryYaml } from "@arise/core";

const DEBOUNCE_MS = 250;
const MAX_BATCH_MS = 1000;

interface WatchHandle {
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: () => void): void;
  close(): void;
}

interface WatchOptions {
  home: string;
  reload(files: string[]): void;
  report(path: string, error: unknown): void;
  ready?(): boolean;
  watch?: (path: string, options: { persistent: boolean }, listener: (type: string, name: string | null) => void) => WatchHandle;
}

interface Registration {
  watcher: WatchHandle;
  identity: string;
}

export class RegistryWatch {
  private readonly paths = new Set<string>();
  private readonly children = new Map<string, Registration>();
  private readonly snapshots = new Map<string, Map<string, string>>();
  private readonly parent: WatchHandle | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startedAt = 0;
  private closed = false;

  constructor(private readonly options: WatchOptions) {
    this.parent = this.open(options.home, (name) => this.refreshChildren(name));
    for (const directory of HOME_REGISTRY_DIRECTORIES) {
      this.refresh(directory);
      this.snapshots.set(directory, this.snapshot(directory));
    }
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.paths.clear();
    this.parent?.close();
    for (const { watcher } of this.children.values()) watcher.close();
    this.children.clear();
  }

  private open(path: string, change: (name: string | null) => void): WatchHandle | undefined {
    try {
      const watcher: WatchHandle = (this.options.watch ?? watch)(path, { persistent: false }, (_, name) => {
        if (!this.closed) change(name);
      });
      watcher.on("error", (error) => {
        if (!this.closed) this.options.report(path, error);
      });
      return watcher;
    } catch (error) {
      this.options.report(path, error);
      return undefined;
    }
  }

  private identity(path: string): string | undefined {
    try {
      const stat = statSync(path, { bigint: true });
      if (!stat.isDirectory()) throw new Error("expected a registry directory");
      return `${stat.dev}:${stat.ino}`;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) this.options.report(path, error);
      return undefined;
    }
  }

  private refreshChildren(name: string | null): void {
    for (const directory of HOME_REGISTRY_DIRECTORIES) {
      if (name && name !== directory) continue;
      const changed = this.refresh(directory);
      if (changed || !name) this.queue(directory);
    }
  }

  private refresh(directory: string): boolean {
    const path = join(this.options.home, directory);
    const identity = this.identity(path);
    const previous = this.children.get(directory);
    if (identity === previous?.identity) return false;
    previous?.watcher.close();
    this.children.delete(directory);
    if (identity === undefined) return true;
    const watcher = this.open(path, (name) => this.childChanged(directory, name));
    if (watcher !== undefined) {
      this.children.set(directory, { identity, watcher });
      watcher.on("close", () => {
        if (this.children.get(directory)?.watcher === watcher) this.children.delete(directory);
      });
    }
    return true;
  }

  private childChanged(directory: string, name: string | null): void {
    if (this.refresh(directory) || !name) this.queue(directory);
    else if (isRegistryYaml(name)) this.queue(`${directory}/${name}`);
  }

  private snapshot(directory: string): Map<string, string> {
    const path = join(this.options.home, directory);
    const files = new Map<string, string>();
    try {
      for (const name of readdirSync(path).filter(isRegistryYaml)) {
        const stat = statSync(join(path, name), { bigint: true, throwIfNoEntry: false });
        if (stat !== undefined) files.set(name, `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`);
      }
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) this.options.report(path, error);
    }
    return files;
  }

  private changedFiles(): string[] {
    for (const directory of HOME_REGISTRY_DIRECTORIES) {
      const prev = this.snapshots.get(directory);
      const next = this.snapshot(directory);
      for (const [name, stamp] of next) if (prev?.get(name) !== stamp) this.paths.add(`${directory}/${name}`);
      for (const name of prev?.keys() ?? []) if (!next.has(name)) this.paths.add(`${directory}/${name}`);
      this.snapshots.set(directory, next);
    }
    return [...this.paths].sort();
  }

  private queue(path: string): void {
    const now = performance.now();
    if (this.paths.size === 0) this.startedAt = now;
    this.paths.add(path);
    clearTimeout(this.timer);
    const delay = Math.max(0, Math.min(DEBOUNCE_MS, this.startedAt + MAX_BATCH_MS - now));
    this.timer = setTimeout(() => this.flush(), delay);
  }

  private flush(): void {
    if (this.closed) return;
    if (this.options.ready?.() === false) {
      this.timer = setTimeout(() => this.flush(), DEBOUNCE_MS);
      return;
    }
    this.timer = undefined;
    const files = this.changedFiles();
    this.paths.clear();
    try {
      this.options.reload(files);
    } catch (error) {
      this.options.report(this.options.home, error);
    }
  }
}
