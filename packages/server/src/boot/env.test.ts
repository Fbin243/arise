import { expect, test } from "bun:test";
import { bootConfig, readProcessEnv, stopFilePath } from "./env.js";

test("boot config reads only named variables and falls back to home-relative defaults", () => {
  const cfg = bootConfig({ ARISE_HOME: "/h", ARISE_PORT: "9000", ARISE_TUNNEL: "off", ARISE_LOCALE: "en" });
  expect(cfg).toEqual({
    home: "/h",
    port: 9000,
    webhookPort: 9001,
    logLevel: "info",
    tunnel: "off",
    worktreeRoot: "/h/worktrees",
    dashboardDir: undefined,
    workspace: undefined,
    locale: "en",
  });
  expect(bootConfig({}).port).toBe(7777);
  expect(stopFilePath("/h")).toBe("/h/STOP");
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
