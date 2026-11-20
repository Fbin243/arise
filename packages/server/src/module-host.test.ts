import { expect, test } from "bun:test";
import { type Builtin, builtinModules } from "@arise/builtins";
import { API_VERSION, type AriseClient } from "@arise/sdk";
import { ModuleHost } from "./module-host.js";

function rig() {
  const log: string[] = [];
  const builtins: Builtin[] = [
    {
      def: { id: "svc", apiVersion: API_VERSION, outputs: ["svc.out"], channels: [{ id: "static", send: async () => undefined }] },
      assets: "",
      service: async () => {
        log.push("start");
        return { stop: async () => void log.push("stop"), channels: [{ id: "live", send: async () => undefined }] };
      },
    },
    { def: { id: "plain", apiVersion: API_VERSION }, assets: "" },
    {
      def: { id: "broken", apiVersion: API_VERSION },
      assets: "",
      service: async () => {
        throw new Error("no token");
      },
    },
  ];
  const host = new ModuleHost({ builtins, log: { info: (m) => void log.push(m), warn: (m) => void log.push(m) } });
  host.bindHost(() => ({}) as AriseClient);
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
  const host = new ModuleHost({ builtins: builtinModules() });
  const ids = host.setFor({}).list.map((m) => m.id);
  expect(ids).toEqual(["intake", "repo", "code", "github", "telegram"]);
});
