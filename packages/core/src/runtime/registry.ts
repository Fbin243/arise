import type { AgentRuntime } from "@arise/sdk/ports";
import { ConfigError } from "../fsm/errors.js";

export class RuntimeRegistry {
  private readonly runtimes = new Map<string, AgentRuntime>();

  register(runtime: AgentRuntime): this {
    this.runtimes.set(runtime.id, runtime);
    return this;
  }

  get(id: string): AgentRuntime | undefined {
    return this.runtimes.get(id);
  }

  has(id: string): boolean {
    return this.runtimes.has(id);
  }

  must(id: string): AgentRuntime {
    const runtime = this.runtimes.get(id);
    if (runtime === undefined) throw new ConfigError(`unknown runtime ${id}`);
    return runtime;
  }

  list(): AgentRuntime[] {
    return [...this.runtimes.values()];
  }
}
