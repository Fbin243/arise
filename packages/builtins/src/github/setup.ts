import { fallbackValue, type AriseClient } from "@arise/sdk";
import type { ServiceHandle } from "../service.js";
import type { GithubConfig } from "./config.js";
import type { ClientFactory } from "./types.js";

const REVERT_WINDOW_MS = 30 * 60_000;

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function setupGithub(host: AriseClient, config: GithubConfig, clientOf: ClientFactory): ServiceHandle {
  const client = clientOf(host.env);
  const register = async (url: string): Promise<void> => {
    const secret = host.env("ARISE_WEBHOOK_SECRET") ?? "";
    if (secret === "") return;
    for (const repo of host.repoList()) {
      await client
        .ensureWebhook(repo.path, url, secret)
        .catch((e: unknown) => host.log.warn(`github webhook registration failed for ${repo.name}: ${message(e)}`));
    }
  };
  const offUrl = host.onPublicUrl((url) => {
    void register(url);
  });
  const offRepo = host.onRepoAdded(() => {
    const url = host.publicUrl();
    if (url !== undefined) void register(url);
  });
  const current = host.publicUrl();
  if (current !== undefined) void register(current);
  const offDeploy = host.onEvent("github.deployment.failed", (event) => {
    if (!config.postMerge.revertOnDeployFailure) return;
    const full = str(event.payload.repo);
    const reason = str(event.payload.reason);
    void revert(host, client, full, reason).catch((e: unknown) => host.log.warn(`github revert failed: ${message(e)}`));
  });
  return {
    stop() {
      offUrl();
      offRepo();
      offDeploy();
      return Promise.resolve();
    },
  };
}

async function revert(host: AriseClient, client: ReturnType<ClientFactory>, full: string, reason: string): Promise<void> {
  const cutoff = Date.now() - REVERT_WINDOW_MS;
  for (const repo of host.repoList()) {
    const slug = await fallbackValue(client.slugOf(repo.path), undefined, (text) => {
      host.log.warn(text);
    });
    if (slug === undefined || `${slug.owner}/${slug.repo}` !== full) continue;
    for (const q of host.questList()) {
      const number = q.facts["pr.number"];
      if (q.repoId !== repo.id || q.facts["pr.merged"] !== true || q.updatedAt < cutoff || typeof number !== "number") continue;
      const r = await client.openRevertPr(repo.path, number, reason);
      host.questEvent(q.id, "post_merge_failed", `${reason}; revert ${r.url}`);
      await host.notify({
        questId: q.id,
        kind: "failed",
        title: "Post-merge deploy failed, revert PR opened",
        text: `${reason}\n${r.url}`,
        actions: ["approve", "reject"],
      });
    }
  }
}
