import { join } from "node:path";
import { createOpenCodeAccounts, type OpenCodeRuntime } from "@arise/adapters";
import type { AccountsHost } from "@arise/core";
import { createAccountsHost, ModelOverrides, type AgentInfo } from "./model-overrides.js";

export async function setupAccounts(
  home: string,
  agents: () => Record<string, AgentInfo>,
  runtime: OpenCodeRuntime,
): Promise<{ accounts: AccountsHost; runtime: OpenCodeRuntime }> {
  const overrides = new ModelOverrides(join(home, "models.json"));
  const accounts = createAccountsHost(await createOpenCodeAccounts(), overrides, agents);
  const wrapped: OpenCodeRuntime = {
    ...runtime,
    runAgent: (a) => runtime.runAgent({ ...a, model: a.fallback === true ? a.model : (overrides.get(a.agent) ?? a.model) }),
  };
  return { accounts, runtime: wrapped };
}
