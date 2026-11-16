import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ALL_AGENTS, type AccountsHost, type AccountsPort, type ModelSetting } from "@arise/core";

export interface AgentInfo {
  role: string;
  model: string;
}

export class ModelOverrides {
  private map: Record<string, string>;

  constructor(private readonly path: string) {
    this.map = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, string>) : {};
  }

  get(agent: string): string | undefined {
    return this.map[agent];
  }

  set(agents: string[], model: string): void {
    for (const a of agents) this.map[a] = model;
    this.save();
  }

  clear(): void {
    this.map = {};
    this.save();
  }

  private save(): void {
    writeFileSync(this.path, JSON.stringify(this.map, null, 2));
  }
}

export function createAccountsHost(port: AccountsPort, overrides: ModelOverrides, agents: () => Record<string, AgentInfo>): AccountsHost {
  return {
    ...port,
    modelSettings(): ModelSetting[] {
      return Object.entries(agents()).map(([agent, info]) => {
        const override = overrides.get(agent);
        return { agent, role: info.role, model: override ?? info.model, overridden: override !== undefined };
      });
    },
    async setModel(agent, model) {
      const known = Object.keys(agents());
      if (agent !== ALL_AGENTS && !known.includes(agent))
        throw new Error(`unknown agent ${agent}; use ${known.join(", ")} or ${ALL_AGENTS}`);
      const available = await port.models();
      if (!available.some((m) => m.ref === model)) throw new Error(`model ${model} is not available; connect its provider first`);
      overrides.set(agent === ALL_AGENTS ? known : [agent], model);
      return `${agent} -> ${model}`;
    },
    resetModels() {
      overrides.clear();
      return "model overrides cleared";
    },
  };
}
