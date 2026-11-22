import { expect, test } from "bun:test";
import type { AriseClient, BusEvent } from "@arise/sdk";
import { GithubConfigSchema } from "./config.js";
import { setupGithub } from "./setup.js";
import type { GithubClient } from "./types.js";

test("revert reports a failed slug lookup instead of swallowing it", async () => {
  const warnings: string[] = [];
  let fire: (event: BusEvent) => void = () => undefined;
  const host = {
    secrets: { get: () => undefined },
    reader: { repos: () => Promise.resolve([{ id: "r", path: "/repo", name: "proj" }]), list: () => Promise.resolve([]) },
    log: {
      info() {},
      warn(text: string) {
        warnings.push(text);
      },
    },
    feed: { onPublicUrl: () => () => undefined, onRepoAdded: () => () => undefined, publicUrl: () => undefined },
    events: {
      onEvent: (_name: string, listener: (event: BusEvent) => void) => {
        fire = listener;
        return () => undefined;
      },
    },
  } as unknown as AriseClient<"reader" | "events" | "feed">;
  const handle = setupGithub(
    host,
    GithubConfigSchema.parse({}),
    () =>
      ({
        slugOf: () => Promise.reject(new Error("no git")),
        ensureWebhook: async () => undefined,
        openRevertPr: async () => ({ url: "http://x" }),
      }) as unknown as GithubClient,
  );
  fire({ payload: { repo: "o/proj", reason: "deploy failed" } } as unknown as BusEvent);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(warnings).toContain("no git");
  await handle.stop();
});
