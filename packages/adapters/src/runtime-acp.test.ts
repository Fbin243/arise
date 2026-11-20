import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { LLM_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import { ACP_FAKE_SERVER } from "./acp-fake-server.js";
import { createAcpRuntime, resolveAcpEnv } from "./runtime-acp.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function request(): AgentStartRequest {
  return {
    runId: "r1",
    questId: "q",
    directory: mkdtempSync(join(tmpdir(), "arise-acp-")),
    agent: "echo",
    model: "acp/echo",
    prompt: "hi",
    binding,
  };
}

function echoRuntime() {
  return createAcpRuntime({
    id: "echo",
    command: process.execPath,
    args: [join(import.meta.dir, "acp-fake-server.ts")],
    env: {},
    capabilities: { ...LLM_RUNTIME_CAPS, structuredOutput: false },
  });
}

test("an acp runtime declared as a command speaks the contract", async () => {
  expect(ACP_FAKE_SERVER).toBe(true);
  const runtime = echoRuntime();
  expect(runtime.id).toBe("echo");
  const result = await collectAgentRun(runtime, request());
  expect(result.text).toBe("ok");
  expect(result.sessionId).toBe("ses-acp");
});

test("a missing command becomes an error event", async () => {
  const runtime = createAcpRuntime({
    id: "gone",
    command: join(tmpdir(), "arise-no-such-acp-agent"),
    args: [],
    env: {},
    capabilities: { ...LLM_RUNTIME_CAPS, structuredOutput: false },
  });
  await expect(collectAgentRun(runtime, request())).rejects.toThrow();
  await runtime.abort("r1");
});

test("resolveAcpEnv copies named keys and records", () => {
  expect(resolveAcpEnv(["A", "B"], (n) => (n === "A" ? "1" : undefined))).toEqual({ A: "1" });
  expect(resolveAcpEnv({ K: "v" }, () => undefined)).toEqual({ K: "v" });
});
