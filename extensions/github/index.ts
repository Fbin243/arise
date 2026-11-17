import { API_VERSION, defineExtension } from "@arise/sdk";
import { lazyClientFactory } from "./src/client.js";
import { type GithubConfig, GithubConfigSchema } from "./src/config.js";
import { EVENTS } from "./src/events.js";
import { githubHooks } from "./src/hooks.js";
import { prStatusProbe } from "./src/probe.js";
import { setupGithub } from "./src/setup.js";
import { mergeStep, openPrStep } from "./src/steps.js";
import type { ClientFactory } from "./src/types.js";

export function createGithubExtension(clientOf: ClientFactory = lazyClientFactory()) {
  return defineExtension<GithubConfig>({
    id: "github",
    apiVersion: API_VERSION,
    description: "GitHub pull requests: open, watch CI and reviews, merge with a policy, webhook events",
    configSchema: GithubConfigSchema,
    requiredEnv: ["GITHUB_TOKEN"],
    steps: {
      "github.open-pr": openPrStep(clientOf),
      "github.merge": mergeStep(clientOf),
    },
    probes: {
      "github.pr-status": prStatusProbe(clientOf),
    },
    events: EVENTS,
    webhooks: {
      "github.hooks": githubHooks(clientOf),
    },
    setup: (host, config) => setupGithub(host, config, clientOf),
  });
}

export const extension = createGithubExtension();
