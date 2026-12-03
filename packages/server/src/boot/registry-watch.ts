import { watch } from "node:fs";
import { dirname, join, relative } from "node:path";
import { type DiskChange, inputDirectory, inputFile, scanInputs, stamp } from "./registry-inputs.js";

const DEBOUNCE_MS = 250;
const MAX_BATCH_MS = 1000;
const CHECK_DIRECTORIES_MS = 1000;

interface WatchHandle {
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: () => void): void;
  close(): void;
}

interface WatchOptions {
  home: string;
  reload(files: DiskChange[]): void | Promise<void>;
  report(path: string, error: unknown): void;
  ready?(): boolean;
  watch?: (path: string, options: { persistent: boolean }, listener: (type: string, name: string | null) => void) => WatchHandle;
}

interface Registration {
  watcher: WatchHandle;
  identity: string;
}

interface Scope {
  root: string;
  repoId: string | null;
  registrations: Map<string, Registration>;
  versions: Map<string, string>;
  files: Map<string, string>;
}

function anchorOf(root: string): string {
  let dir = dirname(root);
  while (!stamp(dir)?.directory && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

function relevant(scope: Scope, dir: string, name: string | null): boolean {
  if (name === null) return true;
  const child = join(dir, name);
  if (scope.root === child || scope.root.startsWith(`${child}/`)) return true;
  const rel = relative(scope.root, child);
  if (rel.startsWith("../")) return false;
  return inputFile(rel, scope.repoId === null) || inputDirectory(rel);
}

export class RegistryWatch {
  private readonly scopes = new Map<string | null, Scope>();
  private readonly pending = new Set<Scope>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startedAt = 0;
  private closed = false;
  private loading = false;
  private cleanup: (() => void) | undefined;
  private readonly directoryCheck: ReturnType<typeof setInterval>;

  constructor(private readonly options: WatchOptions) {
    this.addScope(options.home, null);
    this.directoryCheck = setInterval(() => this.checkDirectories(), CHECK_DIRECTORIES_MS);
    this.directoryCheck.unref();
  }

  addScope(root: string, repoId: string | null): void {
    if (this.closed || this.scopes.has(repoId)) return;
    const scope: Scope = { root, repoId, registrations: new Map(), versions: new Map(), files: new Map() };
    this.scopes.set(repoId, scope);
    this.refresh(scope);
  }

  onStop(cleanup: () => void): void {
    this.cleanup = cleanup;
  }

  get stopped(): boolean {
    return this.closed;
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.directoryCheck);
    this.pending.clear();
    this.cleanup?.();
    for (const scope of this.scopes.values()) {
      for (const { watcher } of scope.registrations.values()) watcher.close();
    }
    this.scopes.clear();
  }

  private open(scope: Scope, path: string, identity: string): void {
    try {
      const watcher: WatchHandle = (this.options.watch ?? watch)(path, { persistent: false }, (_, name) => {
        if (relevant(scope, path, name)) this.queue(scope);
      });
      scope.registrations.set(path, { identity, watcher });
      watcher.on("error", (error) => {
        if (!this.closed) this.options.report(path, error);
      });
      watcher.on("close", () => {
        if (scope.registrations.get(path)?.watcher !== watcher) return;
        scope.registrations.delete(path);
        this.queue(scope);
      });
    } catch (error) {
      this.options.report(path, error);
    }
  }

  private refresh(scope: Scope): DiskChange[] {
    try {
      const next = scanInputs(scope.root, anchorOf(scope.root), scope.repoId === null);
      for (const [path, registration] of scope.registrations) {
        if (next.dirs.get(path) === registration.identity) continue;
        scope.registrations.delete(path);
        registration.watcher.close();
      }
      for (const [path, identity] of next.dirs) {
        if (!scope.registrations.has(path)) this.open(scope, path, identity);
      }
      scope.versions = next.versions;
      const changes = new Set<string>();
      for (const [path, version] of next.files) if (scope.files.get(path) !== version) changes.add(path);
      for (const path of scope.files.keys()) if (!next.files.has(path)) changes.add(path);
      scope.files = next.files;
      return [...changes].sort().map((path) => ({ path, repoId: scope.repoId }));
    } catch (error) {
      this.options.report(scope.root, error);
      this.queue(scope);
      return [];
    }
  }

  private checkDirectories(): void {
    for (const scope of this.scopes.values()) {
      if (this.pending.has(scope)) continue;
      try {
        if (scope.versions.size === 0) {
          if (stamp(scope.root)?.directory) this.queue(scope);
          continue;
        }
        for (const [path, version] of scope.versions) {
          if (stamp(path)?.version === version) continue;
          this.queue(scope);
          break;
        }
      } catch (error) {
        this.options.report(scope.root, error);
      }
    }
  }

  private queue(scope: Scope): void {
    if (this.closed) return;
    const now = performance.now();
    if (this.pending.size === 0) this.startedAt = now;
    this.pending.add(scope);
    clearTimeout(this.timer);
    const delay = Math.max(0, Math.min(DEBOUNCE_MS, this.startedAt + MAX_BATCH_MS - now));
    this.timer = setTimeout(() => this.flush(), delay);
  }

  private flush(): void {
    if (this.closed) return;
    if (this.loading || this.options.ready?.() === false) {
      this.timer = setTimeout(() => this.flush(), DEBOUNCE_MS);
      return;
    }
    this.timer = undefined;
    const scopes = [...this.pending];
    this.pending.clear();
    try {
      const changes = scopes.flatMap((scope) => this.refresh(scope));
      if (changes.length > 0) {
        const loaded = this.options.reload(changes);
        if (loaded !== undefined) this.finish(loaded);
      }
    } catch (error) {
      this.options.report(this.options.home, error);
    }
  }

  private finish(loaded: Promise<void>): void {
    this.loading = true;
    void loaded.then(
      () => {
        this.loading = false;
      },
      (error: unknown) => {
        this.loading = false;
        if (!this.closed) this.options.report(this.options.home, error);
      },
    );
  }
}
