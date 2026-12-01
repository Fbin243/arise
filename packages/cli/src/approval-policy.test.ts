import { afterEach, expect, spyOn, test } from "bun:test";
import { AriseApi } from "./api.js";
import { defineCommand, runCommand } from "citty";
import {
  hasUnattendedGrant,
  methodOperation,
  operationClass,
  policyAllows,
  signalOperation,
  unattendedOperations,
} from "./approval-policy.js";
import { outputClient, registerLocalApproval, requirePrivateConfirmation, runOutput } from "./output.js";
import { registryCommand } from "./registry-command.js";
import { watchSurfaceCommands } from "./watch-surface-command.js";

afterEach(() => {
  registerLocalApproval();
  process.exitCode = 0;
});

const policy = (names: unknown) => ({ scope: "user", repo: null, value: { cli: { unattendedOperations: names } } });

test("signal classification grants only exact approval and quest resume operations", () => {
  expect(signalOperation({ kind: "decide", choice: "approve" })).toBe(methodOperation("decide", ["id", "approve"]));
  expect(signalOperation({ kind: "resume" })).toBe(methodOperation("unpause", ["id"]));
  for (const signal of [
    { kind: "decide", choice: "answer" },
    { kind: "decide", choice: "reject" },
    { kind: "decide", choice: "other" },
    { kind: "decide" },
    { kind: "message" },
    { kind: "unknown" },
  ]) {
    expect(operationClass(signalOperation(signal))).toBe("approval");
  }
});

test("finite execution catalog defaults closed and normalizes legacy and HTTP operations", () => {
  for (const operation of unattendedOperations) {
    expect(operationClass(operation)).toBe("eligible");
    expect(policyAllows(policy([operation]), operation)).toBe(true);
    expect(policyAllows(policy([]), operation)).toBe(false);
  }
  for (const [method, alias] of [
    ["start", "request_submit"],
    ["inspectPack", "pack_inspect"],
    ["inspectPackUpdate", "pack_update_review"],
    ["inspectPackRestore", "pack_restore_review"],
    ["routeTest", "route_test"],
    ["doctor", "doctor_scan"],
  ]) {
    expect(operationClass(method ?? "")).toBe(operationClass(alias ?? ""));
  }
  expect(methodOperation("setCronEnabled", ["id", true])).toBe("cron_enable");
  expect(operationClass(methodOperation("setCronEnabled", ["id", false]))).toBe("routine");
  expect(methodOperation("decide", ["id", "approve"])).toBe("quest_approve");
  expect(operationClass(methodOperation("decide", ["id", "other"]))).toBe("approval");
  expect(operationClass(methodOperation("decide", ["id", "answer"]))).toBe("routine");
  expect(operationClass(methodOperation("editFacts", ["id", {}, false]))).toBe("routine");
  expect(operationClass(methodOperation("editFacts", ["id", {}, true]))).toBe("approval");
  expect(operationClass(methodOperation("switchWorktree", ["id", "path", false]))).toBe("routine");
  expect(operationClass(methodOperation("switchWorktree", ["id", "path", true]))).toBe("approval");
  expect(operationClass(methodOperation("setIntegration", ["id", true]))).toBe("approval");
  expect(operationClass(methodOperation("setIntegration", ["id", false]))).toBe("routine");
});

test("invalid policies, project policy and effective configuration never grant access", () => {
  for (const value of [
    null,
    [],
    {},
    policy(null),
    policy("*"),
    policy(["*"]),
    policy(["quest_start", "unknown"]),
    policy([true]),
    { ...policy(["quest_start"]), scope: "project" },
    { ...policy(["quest_start"]), repo: "repo" },
    { scope: "user", repo: null, value: {}, effective: { cli: { unattendedOperations: ["quest_start"] } } },
    { scope: "user", repo: null, value: { cli: { unattendedOperations: ["quest_start"], bypass: true } } },
  ]) {
    expect(policyAllows(value, "quest_start")).toBe(false);
  }
});

test("execution grants use fresh user-only reads on the selected daemon and revoke immediately", async () => {
  let value: unknown = policy(["quest_start"]);
  const calls: string[] = [];
  const client = outputClient(
    new AriseApi({
      baseUrl: "http://127.0.0.1:18888",
      fetchImpl: async (url) => {
        calls.push(String(url));
        return Response.json(String(url).includes("/config") ? value : { id: "started" });
      },
    }),
  );
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, () => client.start("project-with-policy", "run"));
    expect(calls).toEqual(["http://127.0.0.1:18888/api/config?scope=user", "http://127.0.0.1:18888/api/requests"]);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: { id: "started" } });
    value = policy([]);
    await expect(client.start(undefined, "run")).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(calls).toHaveLength(3);
    value = policy(["quest_start"]);
    await requirePrivateConfirmation("request_submit", {}, client);
    expect(calls).toHaveLength(4);
  } finally {
    log.mockRestore();
  }
});

test("unavailable policy denies unattended use but retains interactive approval", async () => {
  const client = new AriseApi({
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  expect(await hasUnattendedGrant(undefined, "quest_start")).toBe(false);
  expect(await hasUnattendedGrant(client, "quest_start")).toBe(false);
  await expect(requirePrivateConfirmation("request_submit", {}, client)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async () => true);
  await expect(requirePrivateConfirmation("request_submit", {}, client)).resolves.toBeUndefined();
});

test("sensitive and unknown operations cannot be granted and never fetch policy", async () => {
  let calls = 0;
  const client = new AriseApi({
    fetchImpl: async () => {
      calls++;
      return Response.json(policy(unattendedOperations));
    },
  });
  for (const operation of [
    "connectKey",
    "startOauth",
    "completeOauth",
    "key_set",
    "key_delete",
    "provider_connect",
    "pack_install",
    "installPack",
    "removePack",
    "publishPack",
    "pack_settings_set",
    "config_replace",
    "unknown",
    "ask",
    "daemon_restart",
  ]) {
    expect(operationClass(operation)).toBe("approval");
    expect(await hasUnattendedGrant(client, operation)).toBe(false);
    await expect(requirePrivateConfirmation(operation, { confirm: true }, client)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  }
  expect(calls).toBe(0);
});

test("modern cron enable and watch resume use the same grants as execution methods", async () => {
  const calls: { url: string; method: string }[] = [];
  let grants = ["cron_enable", "watch_resume"];
  const client = new AriseApi({
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      return Response.json(String(url).includes("/config") ? policy(grants) : { ok: true });
    },
  });
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const cronArgs = ["enable", "cron", "nightly", "--scope", "user"];
    const watchArgs = ["resume", "11111111-1111-4111-8111-111111111111"];
    const watch = defineCommand({ subCommands: watchSurfaceCommands(client) });
    await runOutput(true, () => runCommand(registryCommand(client), { rawArgs: cronArgs }));
    await runOutput(true, () => runCommand(watch, { rawArgs: watchArgs }));
    expect(process.exitCode).not.toBe(1);
    expect(calls.map((call) => [new URL(call.url).pathname, call.method])).toEqual([
      ["/api/config", "GET"],
      ["/api/cron/nightly", "PATCH"],
      ["/api/config", "GET"],
      ["/api/watches/11111111-1111-4111-8111-111111111111/resume", "POST"],
    ]);
    grants = [];
    await expect(runCommand(registryCommand(client), { rawArgs: cronArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    await expect(runCommand(watch, { rawArgs: watchArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(calls.slice(4).every((call) => new URL(call.url).pathname === "/api/config")).toBe(true);
  } finally {
    log.mockRestore();
  }
});
