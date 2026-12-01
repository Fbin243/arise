import { afterEach, expect, spyOn, test } from "bun:test";
import { ApiError } from "@arise/client";
import { createHash } from "node:crypto";
import { AriseApi } from "./api.js";
import { outputClient, recordResult, registerLocalApproval, registerOwnerPolicy, requirePrivateConfirmation, runOutput } from "./output.js";

afterEach(() => {
  process.exitCode = 0;
  registerLocalApproval();
  registerOwnerPolicy();
});

test("JSON output records native data and suppresses human prose", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, async () => {
      recordResult({ id: "entire-long-quest-id", problems: ["warning"] });
      console.log("human prose");
    });
    expect(log.mock.calls).toEqual([['{"data":{"id":"entire-long-quest-id","problems":["warning"]}}']]);
  } finally {
    log.mockRestore();
  }
});

test("structured errors retain API status and confirmation details", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, () => Promise.reject(new ApiError("conflict", 409, [], { needsConfirm: true, reasons: ["dirty"] })));
    const value = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(value.error.httpStatus).toBe(409);
    expect(value.error.reasons).toEqual(["dirty"]);
    expect(process.exitCode).toBe(1);
  } finally {
    log.mockRestore();
  }
});

test("JSON high-risk operations fail closed before HTTP and do not reflect secrets", async () => {
  let calls = 0;
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  const client = outputClient(
    new AriseApi({
      fetchImpl: async () => {
        calls++;
        return Response.json({ ok: true });
      },
    }),
  );
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, () => client.testScript({ run: "test", kind: "step", env: { PRIVATE: "secret-fixture-value" } }));
    expect(calls).toBe(0);
    expect(approvals).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain("CONFIRMATION_REQUIRED");
    expect(String(log.mock.calls[0]?.[0])).not.toContain("secret-fixture-value");
  } finally {
    log.mockRestore();
  }
});

test("human confirmation fails closed without a broker and on denial", async () => {
  await expect(requirePrivateConfirmation("key_delete", "exact-key")).rejects.toMatchObject({
    code: "CONFIRMATION_REQUIRED",
  });
  const requests: unknown[] = [];
  registerLocalApproval(async (request) => {
    requests.push(request);
    return false;
  });
  await expect(requirePrivateConfirmation("key_delete", "exact-key")).rejects.toMatchObject({
    code: "CONFIRMATION_REQUIRED",
  });
  expect(requests).toEqual([
    {
      operation: "key_delete",
      target: "exact-key",
      requestHash: createHash("sha256").update('{"operation":"key_delete","target":"exact-key"}').digest("hex"),
    },
  ]);
});

test("trusted approval authorizes the exact unchanged target only", async () => {
  const target = { id: "full-id", scope: "project", repo: "/exact/repo" };
  const requests: unknown[] = [];
  registerLocalApproval(async (request) => {
    requests.push(request);
    return true;
  });
  await expect(requirePrivateConfirmation("registry_delete", target)).resolves.toBeUndefined();
  expect(requests).toEqual([
    {
      operation: "registry_delete",
      target,
      requestHash: createHash("sha256")
        .update(JSON.stringify({ operation: "registry_delete", target }))
        .digest("hex"),
    },
  ]);
  registerLocalApproval(async () => {
    target.id = "changed-id";
    return true;
  });
  await expect(requirePrivateConfirmation("registry_delete", target)).rejects.toMatchObject({
    code: "CONFIRMATION_REQUIRED",
  });
});

test("trusted approval binds the daemon identity as well as operation and content", async () => {
  const seen: unknown[] = [];
  registerLocalApproval(async (request) => {
    seen.push(request);
    return true;
  }, "http://127.0.0.1:8123");
  await requirePrivateConfirmation("registry_delete", { id: "exact-id", scope: "user" });
  expect(seen).toEqual([
    {
      operation: "registry_delete",
      target: { id: "exact-id", scope: "user" },
      daemon: "http://127.0.0.1:8123",
      requestHash: createHash("sha256")
        .update('{"operation":"registry_delete","target":{"id":"exact-id","scope":"user"},"daemon":"http://127.0.0.1:8123"}')
        .digest("hex"),
    },
  ]);
});

test("client waits for approval, redacts credentials and leaves emergency stop available", async () => {
  const calls: string[] = [];
  const client = outputClient(
    new AriseApi({
      fetchImpl: async (request) => {
        calls.push(String(request));
        return Response.json({ ok: true });
      },
    }),
  );
  await expect(client.resume()).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  expect(calls).toHaveLength(0);
  await client.stopAll();
  expect(calls).toHaveLength(1);
  registerLocalApproval(async (request) => {
    expect(request.operation).toBe("connectKey");
    expect(request.target).toEqual({ provider: "fixture-provider" });
    expect(JSON.stringify(request)).not.toContain("fixture-private-key");
    expect(calls).toHaveLength(1);
    await Promise.resolve();
    return true;
  });
  await client.connectKey("fixture-provider", "fixture-private-key");
  expect(calls).toHaveLength(2);
  registerLocalApproval(async () => false);
  await expect(client.resume()).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  expect(calls).toHaveLength(2);
});

test("legacy private credential errors cannot reflect the submitted secret into diagnostics", async () => {
  const secret = "arbitrary-private-fixture-value";
  const client = outputClient(
    new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async () => Response.json({ error: secret, problems: [secret] }, { status: 422 }),
    }),
  );
  registerLocalApproval(async () => true);
  const failure: unknown = await client.connectKey("fixture-provider", secret).catch((error: unknown) => error);
  expect(failure).toMatchObject({ status: 422, message: "Private credential operation failed" });
  expect(JSON.stringify(failure)).not.toContain(secret);
});

const routineCalls: [string, (client: AriseApi) => Promise<unknown>][] = [
  ["doctor", (client) => client.doctor()],
  ["route preview", (client) => client.routeTest({ text: "fixture", source: "cli" })],
  ["pack inspection", (client) => client.inspectPack("fixture/tool")],
  ["pack update review", (client) => client.inspectPackUpdate("fixture/tool")],
  ["pack restore review", (client) => client.inspectPackRestore()],
  ["pack outdated", (client) => client.outdatedPacks()],
  ["pack search", (client) => client.searchPacks("fixture", [], false)],
  ["repository registration", (client) => client.addRepo("/fixture/repo")],
  ["non-destructive initialization", (client) => client.initConfig()],
  ["dashboard URL", (client) => client.dashboardUrl()],
];

for (const [name, run] of routineCalls) {
  for (const json of [false, true]) {
    test(`${name} runs unattended with json=${String(json)}`, async () => {
      let calls = 0;
      const client = outputClient(
        new AriseApi({
          fetchImpl: async () => {
            calls++;
            return Response.json({ path: "/dashboard", ok: true });
          },
        }),
      );
      const log = spyOn(console, "log").mockImplementation(() => undefined);
      try {
        await runOutput(json, () => run(client));
        expect(calls).toBe(1);
        expect(process.exitCode).not.toBe(1);
      } finally {
        log.mockRestore();
      }
    });
  }
}

test("owner grants apply to proxy and direct operations in JSON mode but cannot authorize sensitive actions", async () => {
  const daemon = "http://127.0.0.1:7777";
  registerLocalApproval(undefined, daemon);
  registerOwnerPolicy((origin) => origin === daemon);
  let calls = 0;
  const client = outputClient(
    new AriseApi({
      fetchImpl: async () => {
        calls++;
        return Response.json({ ok: true });
      },
    }),
  );
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, async () => {
      await client.resume();
      await requirePrivateConfirmation("request_submit", { text: "fixture" });
      for (const operation of [
        "connectKey",
        "startOauth",
        "completeOauth",
        "installPack",
        "removePack",
        "publishPack",
        "owner_policy_grant",
        "unknown",
      ]) {
        await expect(requirePrivateConfirmation(operation, {})).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
      }
    });
    expect(calls).toBe(1);
    expect(process.exitCode).not.toBe(1);
    registerOwnerPolicy(() => false);
    await expect(client.resume()).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    registerLocalApproval(undefined, "http://127.0.0.1:8888");
    registerOwnerPolicy((origin) => origin === daemon);
    await expect(client.resume()).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(calls).toBe(1);
  } finally {
    log.mockRestore();
  }
});
