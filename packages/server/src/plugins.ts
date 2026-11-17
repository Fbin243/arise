import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import type { AriseHost, NotifierPort, Plugin, PluginHandle } from "@arise/core";

export interface PluginStatus {
  name: string;
  enabled: boolean;
  running: boolean;
  missingEnv: string[];
  error?: string;
}

type Settings = Record<string, { enabled?: boolean }>;

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class PluginManager {
  private readonly handles = new Map<string, PluginHandle>();
  private readonly errors = new Map<string, string>();

  constructor(
    private readonly registry: readonly Plugin[],
    private readonly host: AriseHost,
    private readonly configPath: string,
  ) {}

  readonly notifier: NotifierPort = {
    notify: async (e) => {
      const targets = [...this.handles.values()].flatMap((h) => (h.notifier === undefined ? [] : [h.notifier]));
      await Promise.allSettled(targets.map((n) => n.notify(e)));
    },
  };

  private settings(): Settings {
    if (!existsSync(this.configPath)) return {};
    const doc: unknown = parse(readFileSync(this.configPath, "utf8"));
    if (typeof doc !== "object" || doc === null) return {};
    const plugins = (doc as { plugins?: unknown }).plugins;
    return typeof plugins === "object" && plugins !== null ? (plugins as Settings) : {};
  }

  private persist(name: string, enabled: boolean): void {
    const settings = this.settings();
    settings[name] = { ...settings[name], enabled };
    const doc: unknown = existsSync(this.configPath) ? parse(readFileSync(this.configPath, "utf8")) : {};
    const base = typeof doc === "object" && doc !== null && !Array.isArray(doc) ? doc : {};
    writeFileSync(this.configPath, stringify({ ...base, plugins: settings }));
  }

  private find(name: string): Plugin {
    const plugin = this.registry.find((p) => p.name === name);
    if (plugin === undefined) throw new Error(`unknown plugin ${name}`);
    return plugin;
  }

  private missingEnv(plugin: Plugin): string[] {
    return plugin.requiredEnv.filter((k) => (this.host.env(k) ?? "") === "");
  }

  private isEnabled(plugin: Plugin): boolean {
    const configured = this.settings()[plugin.name]?.enabled;
    return configured ?? this.missingEnv(plugin).length === 0;
  }

  private async launch(plugin: Plugin): Promise<void> {
    if (this.handles.has(plugin.name)) return;
    this.errors.delete(plugin.name);
    const missing = this.missingEnv(plugin);
    if (missing.length > 0) {
      this.errors.set(plugin.name, `missing env: ${missing.join(", ")}`);
      return;
    }
    try {
      this.handles.set(plugin.name, await plugin.start(this.host));
      this.host.log.info(`plugin ${plugin.name} attached`);
    } catch (e) {
      this.errors.set(plugin.name, errMessage(e));
      this.host.log.warn(`plugin ${plugin.name} failed: ${errMessage(e)}`);
    }
  }

  async startEnabled(): Promise<void> {
    for (const plugin of this.registry) if (this.isEnabled(plugin)) await this.launch(plugin);
  }

  async enable(name: string): Promise<PluginStatus> {
    const plugin = this.find(name);
    this.persist(name, true);
    await this.launch(plugin);
    return this.statusOf(plugin);
  }

  async disable(name: string): Promise<PluginStatus> {
    const plugin = this.find(name);
    this.persist(name, false);
    await this.detach(name);
    return this.statusOf(plugin);
  }

  private async detach(name: string): Promise<void> {
    const handle = this.handles.get(name);
    if (handle === undefined) return;
    this.handles.delete(name);
    await handle.stop().catch((e: unknown) => this.host.log.warn(`plugin ${name} stop failed: ${errMessage(e)}`));
  }

  private statusOf(plugin: Plugin): PluginStatus {
    const error = this.errors.get(plugin.name);
    return {
      name: plugin.name,
      enabled: this.isEnabled(plugin),
      running: this.handles.has(plugin.name),
      missingEnv: this.missingEnv(plugin),
      ...(error === undefined ? {} : { error }),
    };
  }

  list(): PluginStatus[] {
    return this.registry.map((p) => this.statusOf(p));
  }

  async stopAll(): Promise<void> {
    for (const name of [...this.handles.keys()]) await this.detach(name);
  }
}
