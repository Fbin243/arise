import { type Builtin, type ServiceHandle, builtinModules } from "@arise/builtins";
import { type Candidate, type ModuleSet, type LoadedModule, buildSet, candidateOf } from "@arise/core";
import type { AriseClient, Channel, ClientContext, ClientPart, ClientParts } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { PackSettings } from "../packs/discover.js";
import { readManifest } from "../packs/manifest.js";

export interface ClientBinding {
  parts: ClientParts;
  context: ClientContext;
}

export interface ModuleHostOptions {
  builtins?: Builtin[];
  assetsDir?: string;
  env: (name: string) => string | undefined;
  log?: { info(message: string): void; warn(message: string): void };
}

export interface ModuleView {
  id: string;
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

function denied<Part extends object>(id: string, name: ClientPart, real: Part): Part {
  return new Proxy(real, {
    get(_target, prop) {
      throw new Error(`module ${id} did not declare client part ${name} (used ${String(prop)})`);
    },
  });
}

function keyOf(ext: LoadedModule): string {
  return ext.id;
}

export class ModuleHost {
  private readonly builtins: Builtin[];
  private readonly candidates: Candidate[];
  private readonly running = new Map<string, ServiceHandle>();
  private readonly errors = new Map<string, string>();
  private binding: (() => ClientBinding) | undefined;
  private readonly env: (name: string) => string | undefined;

  constructor(private readonly o: ModuleHostOptions) {
    this.env = o.env;
    this.builtins = o.builtins ?? builtinModules(undefined, o.assetsDir);
    this.candidates = this.builtins.map((b) => candidateOf(b.def, b.assets));
  }

  channels(): Channel[] {
    const fromDefs = this.candidates.flatMap((c) => c.def?.channels ?? []);
    const fromRunning = [...this.running.values()].flatMap((h) => h.channels ?? []);
    const all = [...fromDefs, ...fromRunning];
    return [...new Map(all.map((ch) => [ch.id, ch])).values()];
  }

  channelOwners(): Map<string, { owner: string; running: boolean }> {
    const owners = new Map<string, { owner: string; running: boolean }>();
    for (const candidate of this.candidates) {
      for (const channel of candidate.def?.channels ?? [])
        owners.set(channel.id, { owner: candidate.id, running: this.running.has(candidate.id) });
    }
    for (const [key, handle] of this.running) {
      for (const channel of handle.channels ?? []) owners.set(channel.id, { owner: key, running: true });
    }
    return owners;
  }

  outputKeys(): string[] {
    return [...new Set(this.candidates.flatMap((c) => c.def?.outputs ?? []))];
  }

  channelOf(id: string): Channel | undefined {
    return this.channels().find((ch) => ch.id === id);
  }

  private serviceOf(id: string) {
    return this.builtins.find((b) => b.def.id === id)?.service;
  }

  private clientFor(id: string, requires: readonly ClientPart[]): AriseClient | undefined {
    const bound = this.binding?.();
    if (bound === undefined) return undefined;
    const part = <Name extends ClientPart>(name: Name): ClientParts[Name] =>
      requires.includes(name) ? bound.parts[name] : denied(id, name, bound.parts[name]);
    return { ...bound.context, control: part("control"), reader: part("reader"), events: part("events"), feed: part("feed") };
  }

  bindClient(factory: () => ClientBinding): void {
    this.binding = factory;
  }

  setFor(config: Record<string, Record<string, unknown>>, settings: PackSettings = {}): ModuleSet {
    const combined = { ...config };
    for (const candidate of this.candidates) {
      if (!existsSync(join(candidate.dir, "arise-pack.yaml"))) continue;
      const manifest = readManifest(candidate.dir).manifest;
      const setting = manifest === undefined ? undefined : settings[manifest.id];
      if (setting === undefined) continue;
      const merged = { ...config[candidate.id], ...setting.config };
      combined[candidate.id] = setting.enabled === undefined ? merged : { ...merged, enabled: setting.enabled };
    }
    return buildSet(this.candidates, combined, this.env);
  }

  async reconcile(sets: ModuleSet[]): Promise<void> {
    const wanted = new Map<string, LoadedModule>();
    for (const set of sets)
      for (const ext of set.active) if (this.serviceOf(ext.id) !== undefined && !wanted.has(keyOf(ext))) wanted.set(keyOf(ext), ext);
    for (const [key, handle] of [...this.running]) {
      if (wanted.has(key)) continue;
      this.running.delete(key);
      await handle.stop().catch((e: unknown) => this.o.log?.warn(`integration stop failed: ${message(e)}`));
    }
    for (const [key, ext] of wanted) {
      if (this.running.has(key)) continue;
      await this.start(key, ext);
    }
  }

  private async start(key: string, ext: LoadedModule): Promise<void> {
    const service = this.serviceOf(ext.id);
    const client = service === undefined ? undefined : this.clientFor(ext.id, service.requires);
    if (service === undefined || client === undefined) return;
    this.errors.delete(key);
    try {
      this.running.set(key, await service.start(client, ext.config));
      this.o.log?.info(`integration ${ext.id} started`);
    } catch (e) {
      this.errors.set(key, message(e));
      this.o.log?.warn(`integration ${ext.id} failed to start: ${message(e)}`);
    }
  }

  async stopAll(): Promise<void> {
    for (const [key, handle] of [...this.running]) {
      this.running.delete(key);
      await ignoreFailure(handle.stop(), (text) => {
        this.o.log?.warn(`integration stop failed: ${text}`);
      });
    }
  }

  view(ext: LoadedModule): ModuleView {
    const def = ext.def;
    const required = [...(def?.requiredEnv ?? [])];
    return {
      id: ext.id,
      status: ext.status,
      enabled: ext.enabled,
      description: def?.description ?? "",
      problems: ext.problems,
      requiredEnv: required,
      missingEnv: required.filter((k) => (this.env(k) ?? "") === ""),
      steps: (def?.actions ?? []).map((action) => action.id),
      probes: (def?.watchers ?? []).map((w) => w.id),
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
