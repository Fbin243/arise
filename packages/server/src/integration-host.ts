import { type Builtin, builtinModules } from "@arise/builtins";
import { type Candidate, type IntegrationSet, type LoadedIntegration, buildSet, candidateOf } from "@arise/core";
import type { AriseClient as Host, Channel, ModuleHandle } from "@arise/sdk/plugin";
import type { NotifierPort } from "@arise/sdk/ports";

export interface IntegrationHostOptions {
  builtins?: Builtin[];
  env?: (name: string) => string | undefined;
  log?: { info(message: string): void; warn(message: string): void };
}

export interface IntegrationView {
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

function keyOf(ext: LoadedIntegration): string {
  return ext.id;
}

export class IntegrationHost {
  private readonly candidates: Candidate[];
  private readonly running = new Map<string, ModuleHandle>();
  private readonly errors = new Map<string, string>();
  private hostFactory: (() => Host) | undefined;
  private readonly env: (name: string) => string | undefined;

  constructor(private readonly o: IntegrationHostOptions) {
    this.env = o.env ?? ((name) => process.env[name]);
    this.candidates = (o.builtins ?? builtinModules()).map((b) => candidateOf(b.def, b.assets));
  }

  channels(): Channel[] {
    const fromDefs = this.candidates.flatMap((c) => c.def?.channels ?? []);
    const fromRunning = [...this.running.values()].flatMap((h) => h.channels ?? []);
    const all = [...fromDefs, ...fromRunning];
    return [...new Map(all.map((ch) => [ch.id, ch])).values()];
  }

  readonly notifier: NotifierPort = {
    notify: async (e) => {
      const list = this.channels();
      const targets = e.deliver === undefined ? list : list.filter((ch) => e.deliver?.includes(ch.id));
      await Promise.allSettled(targets.map((ch) => ch.send(e)));
    },
  };

  outputKeys(): string[] {
    return [...new Set(this.candidates.flatMap((c) => c.def?.outputs ?? []))];
  }

  channelOf(id: string): Channel | undefined {
    return this.channels().find((ch) => ch.id === id);
  }

  bindHost(factory: () => Host): void {
    this.hostFactory = factory;
  }

  setFor(config: Record<string, Record<string, unknown>>): IntegrationSet {
    return buildSet(this.candidates, config, this.env);
  }

  async reconcile(sets: IntegrationSet[]): Promise<void> {
    const wanted = new Map<string, LoadedIntegration>();
    for (const set of sets)
      for (const ext of set.active) if (ext.def?.setup !== undefined && !wanted.has(keyOf(ext))) wanted.set(keyOf(ext), ext);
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

  private async start(key: string, ext: LoadedIntegration): Promise<void> {
    const setup = ext.def?.setup;
    if (setup === undefined || this.hostFactory === undefined) return;
    this.errors.delete(key);
    try {
      this.running.set(key, await setup(this.hostFactory(), ext.config));
      this.o.log?.info(`integration ${ext.id} started`);
    } catch (e) {
      this.errors.set(key, message(e));
      this.o.log?.warn(`integration ${ext.id} failed to start: ${message(e)}`);
    }
  }

  async stopAll(): Promise<void> {
    for (const [key, handle] of [...this.running]) {
      this.running.delete(key);
      await handle.stop().catch(() => undefined);
    }
  }

  view(ext: LoadedIntegration): IntegrationView {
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
