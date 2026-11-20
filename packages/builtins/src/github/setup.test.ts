import { expect, test } from "bun:test";
import type { AriseClient, BusEvent } from "@arise/sdk";
import { GithubConfigSchema } from "./config.js";
import { setupGithub } from "./setup.js";
import type { GithubClient } from "./types.js";

test("revert reports a failed slug lookup instead of swallowing it", async () => {
  const warnings: string[] = [];
  let fire: (event: BusEvent) => void = () => undefined;
  const host = {
    env: () => undefined,
    repoList: () => [{ id: "r", path: "/repo", name: "proj" }],
    questList: () => [],
    log: {
      info() {},
      warn(text: string) {
        warnings.push(text);
      },
    },
    onPublicUrl: () => () => undefined,
    onRepoAdded: () => () => undefined,
    onEvent: (_name: string, listener: (event: BusEvent) => void) => {
      fire = listener;
      return () => undefined;
    },
    publicUrl: () => undefined,
  } as unknown as AriseClient;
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
  await Promise.resolve();
  await Promise.resolve();
  expect(warnings).toContain("no git");
  await handle.stop();
});
