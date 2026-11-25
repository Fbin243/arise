import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createChatBackend, createHttpAccounts } from "@arise/builtins";
import { createApiClient } from "@arise/client";
import { ActivityHub, ApiAuth, ChangeBroadcaster, createApp } from "@arise/server";
import { makeRig } from "./behavior/support.js";

const GATED = [
  "id: gated",
  "steps:",
  "  - id: seed",
  "    uses: facts.set",
  "    with:",
  "      values:",
  "        ready: true",
  "  - id: gate",
  "    needs:",
  "      - seed",
  "    uses: approval",
  "    with:",
  "      message: ship?",
  "  - id: done",
  "    needs:",
  "      - gate",
  "    uses: channel.send",
  "    with:",
  "      message: shipped",
].join("\n");

const accounts = {
  models: () => Promise.resolve([{ ref: "p/m", provider: "p", name: "M" }]),
  providers: () => Promise.resolve([{ id: "p", name: "P", connected: true, methods: [] }]),
  connectKey: () => Promise.resolve(),
  startOauth: () => Promise.resolve({ attemptId: "a1", url: "https://x.test", instructions: "", needsCode: false }),
  oauthStatus: () => Promise.resolve({ status: "pending" as const }),
  completeOauth: () => Promise.resolve(),
};

function chat() {
  const rig = makeRig({ tree: { "pipelines/gated.yaml": GATED, "config.yaml": "configVersion: 1\nroutes:\n  - pipeline: gated\n" } });
  const stopFile = join(rig.dir, "STOP");
  const app = createApp({
    auth: new ApiAuth("test-api-token"),
    engine: rig.engine,
    accounts,
    cdc: new ChangeBroadcaster(rig.engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile,
  });
  const api = createApiClient("http://127.0.0.1:7777", async (input, init) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    request.headers.set("authorization", "Bearer test-api-token");
    return await app.fetch(request);
  });
  return { rig, stopFile, backend: createChatBackend(api), accounts: createHttpAccounts(api) };
}

describe("chat commands as an http client of the daemon app", () => {
  it("runs a quest from /quest to /approve through the typed client, with no direct store access", async () => {
    const { rig, backend } = chat();
    expect(await backend.repos()).toContain("proj");
    expect(await backend.status()).toBe("no quests");
    const accepted = await backend.quest("ship it", { repo: "proj" });
    const id8 = /quest ([0-9a-f]{8}) accepted/.exec(accepted)?.[1] ?? "";
    expect(id8).not.toBe("");
    await rig.settle();
    expect(await backend.status()).toContain(id8);
    expect(await backend.show(id8)).toContain(`[${id8}]`);
    expect(await backend.logs(id8)).toBe("no activity recorded");
    expect(await backend.act("approve", id8)).toBe(`approved ${id8}`);
    await rig.settle();
    const [row] = rig.engine.store.quests.all();
    expect(row?.completed).toBe(1);
  });

  it("stops and restarts through the api and reports unknown quests as errors", async () => {
    const { rig, backend } = chat();
    const accepted = await backend.quest("hold on", { repo: "proj" });
    const id8 = /quest ([0-9a-f]{8})/.exec(accepted)?.[1] ?? "";
    await rig.settle();
    expect(await backend.say("steer", id8, "go slower")).toBe(`sent to ${id8}`);
    expect(await backend.act("stop", id8)).toBe(`stopped ${id8}`);
    expect(rig.engine.store.quests.all()[0]?.terminated).toBeGreaterThan(0);
    await expect(backend.act("approve", "ffffffff")).rejects.toThrow("unknown quest ffffffff");
    await expect(backend.quest("x", { repo: "nope" })).rejects.toThrow("unknown repo nope");
  });

  it("toggles the global stop file and exposes accounts over http", async () => {
    const { backend, stopFile, accounts: remote } = chat();
    expect(await backend.stopAll()).toBe("global stop engaged");
    expect(existsSync(stopFile)).toBe(true);
    expect(await backend.resume()).toBe("global stop cleared");
    expect(existsSync(stopFile)).toBe(false);
    expect((await remote.models()).map((m) => m.ref)).toEqual(["p/m"]);
    expect((await remote.providers())[0]?.id).toBe("p");
    expect((await remote.startOauth("p", "m")).attemptId).toBe("a1");
    expect((await remote.oauthStatus("p", "a1")).status).toBe("pending");
    await remote.connectKey("p", "k");
    await remote.completeOauth("p", "a1", "code");
    await remote.completeOauth("p", "a1");
  });
});
