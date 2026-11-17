import { join } from "node:path";
import {
  BUNDLED_EXTENSIONS_DIR,
  type Candidate,
  type Extension,
  type ExtensionHandle,
  type ExtensionPorts,
  type ExtensionSet,
  type ExtensionSource,
  type Host,
  type LoadedExtension,
  type NotifierPort,
  buildSet,
  candidateOf,
  discoverCandidates,
} from "@arise/core";

export interface ExtensionHostOptions {
  home: string | null;
  bundledDir?: string;
  env?: (name: string) => string | undefined;
  log?: { info(message: string): void; warn(message: string): void };
}

export interface ExtensionView {
  id: string;
  source: ExtensionSource;
  status: string;
  enabled: boolean;
  description: string;
  problems: string[];
  requiredEnv: string[];
  missingEnv: string[];
  steps: string[];
  probes: string[];
  events: string[];
  webhooks: string[];
  config: unknown;
  rawConfig: Record<string, unknown>;
  running: boolean;
  runtimeError: string | null;
  dir: string;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function keyOf(ext: LoadedExtension): string {
  return ext.dir === "" ? `mem:${ext.id}` : ext.dir;
}

export class ExtensionHost {
  private base: Candidate[] = [];
  private readonly extra: Candidate[] = [];
  private readonly project = new Map<string, Candidate[]>();
  private readonly running = new Map<string, ExtensionHandle>();
  private readonly errors = new Map<string, string>();
  private hostFactory: (() => Host) | undefined;
  private readonly env: (name: string) => string | undefined;

  constructor(private readonly o: ExtensionHostOptions) {
    this.env = o.env ?? ((name) => process.env[name]);
  }

  readonly notifier: NotifierPort = {
    notify: async (e) => {
      const targets = [...this.running.values()].flatMap((h) => (h.notifier === undefined ? [] : [h.notifier]));
      await Promise.allSettled(targets.map((n) => n.notify(e)));
    },
  };

  bindHost(factory: () => Host): void {
    this.hostFactory = factory;
  }

  async loadBase(): Promise<void> {
    const bundled = await discoverCandidates(this.o.bundledDir ?? BUNDLED_EXTENSIONS_DIR, "bundled");
    const user = this.o.home === null ? [] : await discoverCandidates(join(this.o.home, "extensions"), "user");
    this.base = [...bundled, ...user];
  }

  async loadProject(path: string): Promise<void> {
    this.project.set(path, await discoverCandidates(join(path, ".arise", "extensions"), "project"));
  }

  add(def: Extension, source: ExtensionSource = "bundled", dir = ""): void {
    this.extra.push(candidateOf(def, source, dir));
  }

  setFor(path: string | null, config: Record<string, Record<string, unknown>>): ExtensionSet {
    const project = path === null ? [] : (this.project.get(path) ?? []);
    return buildSet([...this.base, ...this.extra, ...project], config, this.env);
  }

  overrides(set: ExtensionSet): ExtensionPorts {
    const out: ExtensionPorts = {};
    for (const ext of set.active) {
      const p = ext.def?.ports;
      if (p?.runtime !== undefined) out.runtime ??= p.runtime;
      if (p?.workspace !== undefined) out.workspace ??= p.workspace;
      if (p?.shell !== undefined) out.shell ??= p.shell;
    }
    return out;
  }

  async reconcile(sets: ExtensionSet[]): Promise<void> {
    const wanted = new Map<string, LoadedExtension>();
    for (const set of sets)
      for (const ext of set.active) if (ext.def?.setup !== undefined && !wanted.has(keyOf(ext))) wanted.set(keyOf(ext), ext);
    for (const [key, handle] of [...this.running]) {
      if (wanted.has(key)) continue;
      this.running.delete(key);
      await handle.stop().catch((e: unknown) => this.o.log?.warn(`extension stop failed: ${message(e)}`));
    }
    for (const [key, ext] of wanted) {
      if (this.running.has(key)) continue;
      await this.start(key, ext);
    }
  }

  private async start(key: string, ext: LoadedExtension): Promise<void> {
    const setup = ext.def?.setup;
    if (setup === undefined || this.hostFactory === undefined) return;
    this.errors.delete(key);
    try {
      this.running.set(key, await setup(this.hostFactory(), ext.config));
      this.o.log?.info(`extension ${ext.id} started`);
    } catch (e) {
      this.errors.set(key, message(e));
      this.o.log?.warn(`extension ${ext.id} failed to start: ${message(e)}`);
    }
  }

  async stopAll(): Promise<void> {
    for (const [key, handle] of [...this.running]) {
      this.running.delete(key);
      await handle.stop().catch(() => undefined);
    }
  }

  view(ext: LoadedExtension): ExtensionView {
    const def = ext.def;
    const required = [...(def?.requiredEnv ?? [])];
    return {
      id: ext.id,
      source: ext.source,
      status: ext.status,
      enabled: ext.enabled,
      description: def?.description ?? "",
      problems: ext.problems,
      requiredEnv: required,
      missingEnv: required.filter((k) => (this.env(k) ?? "") === ""),
      steps: Object.keys(def?.steps ?? {}),
      probes: Object.keys(def?.probes ?? {}),
      events: Object.keys(def?.events ?? {}),
      webhooks: Object.keys(def?.webhooks ?? {}),
      config: ext.config ?? null,
      rawConfig: ext.rawConfig,
      running: this.running.has(keyOf(ext)),
      runtimeError: this.errors.get(keyOf(ext)) ?? null,
      dir: ext.dir,
    };
  }
}
