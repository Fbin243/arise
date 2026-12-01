import { expect, test } from "bun:test";
import { bootConfig, isLoopbackHost, pidFilePath, readProcessEnv, stopFilePath, upgradeConfig } from "./env.js";

test("boot config reads only named variables and falls back to home-relative defaults", () => {
  const cfg = bootConfig({ ARISE_HOME: "/h", ARISE_PORT: "9000", ARISE_TUNNEL: "off", ARISE_LOCALE: "en" });
  expect(cfg).toEqual({
    home: "/h",
    host: "127.0.0.1",
    allowedHosts: [],
    port: 9000,
    webhookPort: 9001,
    logLevel: "info",
    tunnel: "off",
    worktreeRoot: "/h/worktrees",
    dashboardDir: undefined,
    workspace: undefined,
    locale: "en",
    parentPid: undefined,
    parentStartId: undefined,
  });
  expect(bootConfig({}).port).toBe(7777);
  expect(stopFilePath("/h")).toBe("/h/STOP");
});

test("parent start identity is retained exactly when present and omitted when empty", () => {
  const startId = "Wed Dec  2 09:00:00 2026";
  expect(bootConfig({ ARISE_PARENT_START_ID: startId }).parentStartId).toBe(startId);
  expect(bootConfig({ ARISE_PARENT_START_ID: "" }).parentStartId).toBeUndefined();
  expect(bootConfig({ ARISE_PARENT_START_ID: "   " }).parentStartId).toBeUndefined();
});

test("boot config disables the tunnel by default and requires explicit quick opt-in", () => {
  expect(bootConfig({}).tunnel).toBe("none");
  expect(bootConfig({ ARISE_TUNNEL: "none" }).tunnel).toBe("none");
  expect(bootConfig({ ARISE_TUNNEL: "quick" }).tunnel).toBe("quick");
});

test("process env snapshot only keeps defined strings", () => {
  const vars = readProcessEnv();
  expect(typeof vars["PATH"]).toBe("string");
  expect(Object.values(vars).every((v) => typeof v === "string")).toBe(true);
});

test("bind host defaults to loopback and allowed hosts are a trimmed comma list", () => {
  expect(bootConfig({}).host).toBe("127.0.0.1");
  expect(bootConfig({}).allowedHosts).toEqual([]);
  expect(bootConfig({ ARISE_HOST: "0.0.0.0", ARISE_ALLOWED_HOSTS: " a.example, b.example:8443 ,," })).toMatchObject({
    host: "0.0.0.0",
    allowedHosts: ["a.example", "b.example:8443"],
  });
});

test("loopback detection covers IPv4, IPv6 and localhost only", () => {
  for (const host of ["127.0.0.1", "127.1.2.3", "localhost", "::1", "[::1]"]) expect(isLoopbackHost(host)).toBe(true);
  for (const host of ["0.0.0.0", "::", "192.168.1.5", "example.com", "127.0.0.1.example.com", ""]) expect(isLoopbackHost(host)).toBe(false);
});

test("the parent pid is read only when it is a plain positive integer above one", () => {
  expect(bootConfig({ ARISE_PARENT_PID: "4242" }).parentPid).toBe(4242);
  for (const bad of ["", "abc", "-5", "1", "0", "12x", "1.5"]) expect(bootConfig({ ARISE_PARENT_PID: bad }).parentPid).toBeUndefined();
  expect(bootConfig({}).parentPid).toBeUndefined();
  expect(pidFilePath("/h")).toBe("/h/state/daemon.pid");
});

test("upgrade policy is on for loopback, opt-in for exposed hosts and tunable by the operator", () => {
  expect(upgradeConfig({})).toEqual({ enabled: true, drainMs: 300_000, readinessMs: 60_000 });
  expect(upgradeConfig({ ARISE_HOST: "0.0.0.0" }).enabled).toBe(false);
  expect(upgradeConfig({ ARISE_HOST: "0.0.0.0", ARISE_UPGRADE_ENABLED: "true" }).enabled).toBe(true);
  expect(upgradeConfig({ ARISE_UPGRADE_ENABLED: "false" }).enabled).toBe(false);
  expect(upgradeConfig({ ARISE_UPGRADE_DRAIN_MS: "60000", ARISE_UPGRADE_READINESS_MS: "5000" })).toMatchObject({
    drainMs: 60_000,
    readinessMs: 5000,
  });
  expect(upgradeConfig({ ARISE_UPGRADE_DRAIN_MS: "5", ARISE_UPGRADE_READINESS_MS: "x" })).toMatchObject({
    drainMs: 300_000,
    readinessMs: 60_000,
  });
});
