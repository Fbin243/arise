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

export type GithubHost = AriseClient<"reader" | "events" | "feed">;

export function setupGithub(host: GithubHost, config: GithubConfig, clientOf: ClientFactory): ServiceHandle {
  const client = clientOf((name) => host.secrets.get(name));
  const register = async (url: string): Promise<void> => {
    const secret = host.secrets.get("ARISE_WEBHOOK_SECRET") ?? "";
    if (secret === "") return;
    for (const repo of await host.reader.repos()) {
      await client
        .ensureWebhook(repo.path, url, secret)
        .catch((e: unknown) => host.log.warn(`github webhook registration failed for ${repo.name}: ${message(e)}`));
    }
  };
  const offUrl = host.feed.onPublicUrl((url) => {
    void register(url);
  });
  const offRepo = host.feed.onRepoAdded(() => {
    const url = host.feed.publicUrl();
    if (url !== undefined) void register(url);
  });
  const current = host.feed.publicUrl();
  if (current !== undefined) void register(current);
  const offDeploy = host.events.onEvent("github.deployment.failed", (event) => {
    if (!config.postMerge.revertOnDeployFailure) return;
    const full = str(event.payload["repo"]);
    const reason = str(event.payload["reason"]);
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

async function revert(host: GithubHost, client: ReturnType<ClientFactory>, full: string, reason: string): Promise<void> {
  const cutoff = Date.now() - REVERT_WINDOW_MS;
  for (const repo of await host.reader.repos()) {
    const slug = await fallbackValue(client.slugOf(repo.path), undefined, (text) => {
      host.log.warn(text);
    });
    if (slug === undefined || `${slug.owner}/${slug.repo}` !== full) continue;
    for (const q of await host.reader.list()) {
      const number = q.facts["pr.number"];
      if (q.repoId !== repo.id || q.facts["pr.merged"] !== true || q.updatedAt < cutoff || typeof number !== "number") continue;
      const r = await client.openRevertPr(repo.path, number, reason);
      host.events.annotate(q.id, "post_merge_failed", `${reason}; revert ${r.url}`);
      await host.events.notify({
        questId: q.id,
        kind: "failed",
        title: "Post-merge deploy failed, revert PR opened",
        text: `${reason}\n${r.url}`,
        actions: ["approve", "reject"],
      });
    }
  }
}
