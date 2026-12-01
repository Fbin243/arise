import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import type { AgentStartRequest } from "@arise/sdk/ports";
import { createOpenCodeRuntime } from "./runtime.js";
import { OPENCODE_UNAVAILABLE, unavailableHost } from "./unavailable.js";

const request: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "writer",
  model: "test/fake",
  prompt: "hi",
  binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
};

test("a missing opencode binary degrades the runtime instead of failing startup", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-no-opencode-"));
  const warnings: string[] = [];
  try {
    const runtime = await createOpenCodeRuntime({
      home,
      inheritedEnv: { HOME: home, PATH: join(home, "empty") },
      warn: (message) => warnings.push(message),
    });
    expect(warnings.some((message) => message.includes(OPENCODE_UNAVAILABLE))).toBe(true);
    await expect(runtime.ping?.()).rejects.toThrow(OPENCODE_UNAVAILABLE);
    await expect(collectAgentRun(runtime, request)).rejects.toThrow(OPENCODE_UNAVAILABLE);
    await expect(runtime.complete("test/fake", "hi")).rejects.toThrow(OPENCODE_UNAVAILABLE);
    expect(runtime.configure([])).toBeUndefined();
    await runtime.close();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the unavailable host rejects calls at any depth and idles its event streams", async () => {
  const host = unavailableHost("gone");
  await expect(host.model.list({ types: ["chat"] })).rejects.toThrow("gone");
  await expect(host.integration.oauth.connect({ integrationID: "x", methodID: "y" })).rejects.toThrow("gone");
  expect(host.configure).toBeUndefined();
  const controller = new AbortController();
  const stream = host.event.subscribe({ types: ["permission.asked"], signal: controller.signal })[Symbol.asyncIterator]();
  const next = stream.next();
  controller.abort();
  expect(await next).toEqual({ done: true, value: undefined });
  await host.close();
});
