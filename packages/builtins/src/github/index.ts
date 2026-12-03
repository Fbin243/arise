import { API_VERSION, type Module } from "@arise/sdk";
import { lazyClientFactory } from "./client.js";
import { GithubConfigSchema } from "./config.js";
import { EVENTS, observeSnapshots } from "./events.js";
import { githubHooks } from "./hooks.js";
import { prStatusWatcher } from "./probe.js";
import { setupGithub } from "./setup.js";
import { mergeAction, openPrAction } from "./actions.js";
import type { BuiltinService } from "../service.js";
import type { ClientFactory } from "./types.js";

export function createGithubModule(clientOf: ClientFactory = lazyClientFactory()): Module {
  const observe = observeSnapshots();
  return {
    id: "github",
    apiVersion: API_VERSION,
    description: "GitHub pull requests: open, watch CI and reviews, merge with a policy, webhook events",
    configSchema: GithubConfigSchema,
    requiredEnv: ["GITHUB_TOKEN"],
    outputs: ["pr.number", "pr.repo"],
    actions: [openPrAction(clientOf), mergeAction(clientOf)],
    watchers: [prStatusWatcher(clientOf, observe)],
    events: EVENTS,
    webhooks: {
      "github.hooks": githubHooks(clientOf, observe),
    },
  };
}

export function githubService(clientOf: ClientFactory = lazyClientFactory()): BuiltinService {
  return {
    requires: ["reader", "events", "feed"],
    start: (host, config) => Promise.resolve(setupGithub(host, GithubConfigSchema.parse(config), clientOf)),
  };
}
