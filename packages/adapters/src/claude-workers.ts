import { AsyncLocalStorage } from "node:async_hooks";
import type { Host } from "./opencode-client.js";
import type { ClaudeAccounts } from "./claude-accounts.js";
import type { Profile } from "./runtime-opencode/policy.js";

export class ClaudeWorkers {
  private readonly workers = new Map<string, Promise<Host>>();
  private readonly current = new AsyncLocalStorage<string>();
  private profiles: Profile[] = [];
  private readonly included = new Map<string, Profile>();
  private extra: Profile | undefined;
  private closed = false;

  constructor(
    readonly accounts: ClaudeAccounts,
    private readonly create: (directory: string) => Promise<Host>,
    private readonly attach: (host: Host) => void,
  ) {}

  async worker(credential: string): Promise<Host> {
    if (this.closed) throw new Error("Native account runtime is closed");
    const existing = this.workers.get(credential);
    if (existing) return existing;
    const directory = this.accounts.directory(credential);
    if (directory === undefined) throw new Error("Native account is not isolated");
    const starting = this.start(directory);
    this.workers.set(credential, starting);
    try {
      return await starting;
    } catch (error) {
      this.workers.delete(credential);
      throw error;
    }
  }

  private async start(directory: string): Promise<Host> {
    const host = await this.create(directory);
    try {
      host.configure?.(this.catalog());
      await host.apply?.(this.extra);
      if (this.closed) throw new Error("Native account runtime is closed");
      this.attach(host);
      return host;
    } catch (error) {
      try {
        await host.close();
      } catch (cause) {
        throw new Error("Native runtime preparation and cleanup failed", { cause: new AggregateError([error, cause], "Runtime failures") });
      }
      throw error;
    }
  }

  async withAccount<T>(credential: string | undefined, run: () => Promise<T>): Promise<T> {
    if (credential === undefined || this.accounts.directory(credential) === undefined) return run();
    await this.worker(credential);
    return this.current.run(credential, run);
  }

  async target(session?: string): Promise<{ credential: string; host: Host } | undefined> {
    const credential = session === undefined ? this.current.getStore() : this.accounts.credential(session);
    if (credential === undefined) return undefined;
    return { credential, host: await this.worker(credential) };
  }

  configure(profiles: Profile[]): void {
    this.profiles = profiles;
    this.included.clear();
    this.extra = undefined;
  }

  async apply(profile?: Profile): Promise<void> {
    this.extra = profile;
    if (profile !== undefined) this.included.set(profile.id, profile);
    for (const starting of this.workers.values()) {
      const host = await starting;
      host.configure?.(this.catalog());
      await host.apply?.(profile);
    }
  }

  private catalog(): Profile[] {
    const profiles = new Map(this.profiles.map((profile) => [profile.id, profile]));
    for (const profile of this.included.values()) profiles.set(profile.id, profile);
    return [...profiles.values()];
  }

  async close(): Promise<void> {
    this.closed = true;
    const results = await Promise.allSettled([...this.workers.values()].map(async (starting) => (await starting).close()));
    if (results.some((result) => result.status === "rejected")) throw new Error("One or more native account runtimes could not close");
  }
}
