import { API_VERSION, defineIntegration } from "@arise/sdk";
import { lazyClientFactory } from "./client.js";
import { type GithubConfig, GithubConfigSchema } from "./config.js";
import { EVENTS } from "./events.js";
import { githubHooks } from "./hooks.js";
import { prStatusProbe } from "./probe.js";
import { setupGithub } from "./setup.js";
import { mergeStep, openPrStep } from "./steps.js";
import type { ClientFactory } from "./types.js";

export function createGithubIntegration(clientOf: ClientFactory = lazyClientFactory()) {
  return defineIntegration<GithubConfig>({
    id: "github",
    apiVersion: API_VERSION,
    description: "GitHub pull requests: open, watch CI and reviews, merge with a policy, webhook events",
    configSchema: GithubConfigSchema,
    requiredEnv: ["GITHUB_TOKEN"],
    outputs: ["pr.number", "pr.repo"],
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

export const integration = createGithubIntegration();
