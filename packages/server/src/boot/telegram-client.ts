import type { ServiceHandle, TelegramClient } from "@arise/builtins";
import type { ClientLogger } from "@arise/sdk/plugin";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { createEnv } from "../app/env.js";
import { loadConfigFile, userConfigPath } from "../infra/config-files.js";
import { bootConfig, type Vars } from "./env.js";
import { readDotEnv } from "./secrets.js";

export interface TelegramClientDeps {
  setup(client: TelegramClient): Promise<ServiceHandle>;
  accounts(apiUrl: string): ProviderAuthPort;
  log: ClientLogger;
}

export function apiUrlOf(vars: Vars): string {
  return vars["ARISE_API_URL"] ?? `http://127.0.0.1:${String(bootConfig(vars).port)}`;
}

export function startTelegramClient(vars: Vars, deps: TelegramClientDeps): Promise<ServiceHandle> {
  const cfg = bootConfig(vars);
  const apiUrl = apiUrlOf(vars);
  return deps.setup({
    secrets: createEnv({ ...readDotEnv(cfg.home), ...vars }),
    log: deps.log,
    locale: cfg.locale ?? loadConfigFile(userConfigPath(cfg.home)).config.notify.locale,
    providers: deps.accounts(apiUrl),
    apiUrl,
  });
}
