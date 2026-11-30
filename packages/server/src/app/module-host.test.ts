import { expect, test } from "bun:test";
import { type Builtin, builtinModules } from "@arise/builtins";
import { API_VERSION, type ClientContext, type ClientParts } from "@arise/sdk";
import { PackSettingSchema } from "../packs/discover.js";
import { ModuleHost } from "./module-host.js";

const stubParts: ClientParts = {
  control: {
    create: async () => "id",
    decide: async () => undefined,
    message: async () => undefined,
    stop: async () => undefined,
    restart: async () => undefined,
  },
  reader: { list: async () => [], get: async () => undefined, logs: async () => [], repos: async () => [] },
  events: { emit: () => true, onEvent: () => () => undefined, notify: async () => undefined, annotate: () => undefined },
  feed: {
    onQuestChange: () => () => undefined,
    onActivity: () => () => undefined,
    onRepoAdded: () => () => undefined,
    onPublicUrl: () => () => undefined,
    publicUrl: () => undefined,
  },
};

const stubContext: ClientContext = {
  secrets: { get: () => undefined },
  log: { info() {}, warn() {} },
  locale: "en",
  providers: {
    models: async () => [],
    providers: async () => [],
    connectKey: async () => undefined,
    startOauth: async () => ({ attemptId: "a", url: "", instructions: "", needsCode: false }),
    oauthStatus: async () => ({ status: "pending" }),
    completeOauth: async () => undefined,
  },
  apiUrl: "http://127.0.0.1:1",
};

function rig() {
  const log: string[] = [];
  const builtins: Builtin[] = [
    {
      def: { id: "svc", apiVersion: API_VERSION, outputs: ["svc.out"], channels: [{ id: "static", send: async () => undefined }] },
      assets: "",
      service: {
        requires: [],
        start: async () => {
          log.push("start");
          return { stop: async () => void log.push("stop"), channels: [{ id: "live", send: async () => undefined }] };
        },
      },
    },
    { def: { id: "plain", apiVersion: API_VERSION }, assets: "" },
    {
      def: { id: "broken", apiVersion: API_VERSION },
      assets: "",
      service: {
        requires: [],
        start: async () => {
          throw new Error("no token");
        },
      },
    },
  ];
  const host = new ModuleHost({ builtins, env: () => undefined, log: { info: (m) => void log.push(m), warn: (m) => void log.push(m) } });
  host.bindClient(() => ({ parts: stubParts, context: stubContext }));
  return { host, log };
}

test("starts the services of active modules once and stops them when the module goes away", async () => {
  const { host, log } = rig();
  const set = host.setFor({});
  await host.reconcile([set]);
  await host.reconcile([set]);
  expect(log.filter((l) => l === "start")).toHaveLength(1);
  expect(
    host
      .channels()
      .map((c) => c.id)
      .sort(),
  ).toEqual(["live", "static"]);
  expect(host.channelOf("live")?.id).toBe("live");
  expect(host.channelOwners().get("live")).toEqual({ owner: "svc", running: true });
  expect(host.channelOwners().get("static")).toEqual({ owner: "svc", running: true });
  expect(host.outputKeys()).toEqual(["svc.out"]);
  const view = host.view(
    set.get("svc") ??
      (() => {
        throw new Error("missing");
      })(),
  );
  expect(view).toMatchObject({ id: "svc", running: true, runtimeError: null });
  await host.reconcile([host.setFor({ svc: { enabled: false } })]);
  expect(log).toContain("stop");
  expect(host.channels().map((c) => c.id)).toEqual(["static"]);
  expect(host.channelOwners().get("static")).toEqual({ owner: "svc", running: false });
  expect(host.channelOwners().has("live")).toBe(false);
});

test("a failing service is reported on the module view and does not block the others", async () => {
  const { host, log } = rig();
  const set = host.setFor({});
  await host.reconcile([set]);
  const broken = set.get("broken");
  expect(broken && host.view(broken)).toMatchObject({ running: false, runtimeError: "no token" });
  expect(log.some((l) => l.includes("broken failed to start"))).toBe(true);
  await host.stopAll();
  expect(log.filter((l) => l === "stop")).toHaveLength(1);
});

test("the bundled builtins expose their services without any setup in the module contract", () => {
  const host = new ModuleHost({ builtins: builtinModules(), env: () => undefined });
  const ids = host.setFor({}).list.map((m) => m.id);
  expect(ids).toEqual(["router", "repo", "code", "github", "telegram"]);
});

test("module assets resolve under the configured assets directory", () => {
  const host = new ModuleHost({ assetsDir: "/opt/arise/builtins", env: () => undefined });
  const dirs = host
    .setFor({})
    .list.map((m) => m.dir)
    .filter((dir) => dir !== "");
  expect(dirs).toEqual(["/opt/arise/builtins/router", "/opt/arise/builtins/code", "/opt/arise/builtins/github"]);
});

test("a service only reaches the client parts it declared", async () => {
  const seen: string[] = [];
  const builtins: Builtin[] = [
    {
      def: { id: "narrow", apiVersion: API_VERSION },
      assets: "",
      service: {
        requires: ["reader"],
        start: async (client) => {
          seen.push(`repos:${String((await client.reader.repos()).length)}`);
          try {
            client.control.create("x", {});
          } catch (e) {
            seen.push(e instanceof Error ? e.message : String(e));
          }
          return { stop: async () => undefined };
        },
      },
    },
  ];
  const host = new ModuleHost({ builtins, env: () => undefined });
  host.bindClient(() => ({ parts: stubParts, context: stubContext }));
  await host.reconcile([host.setFor({})]);
  expect(seen[0]).toBe("repos:0");
  expect(seen[1]).toContain("module narrow did not declare client part control");
});

test("a pack entry carrying only config does not re-enable a disabled module", () => {
  const host = new ModuleHost({ builtins: builtinModules(), env: () => undefined });
  const set = host.setFor({ code: { enabled: false } }, { "arise/code": PackSettingSchema.parse({ config: {} }) });
  expect(set.get("code")?.enabled).toBe(false);
  const forced = host.setFor({ code: { enabled: false } }, { "arise/code": { enabled: true, config: {} } });
  expect(forced.get("code")?.enabled).toBe(true);
});
