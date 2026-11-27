import { expect, test } from "bun:test";
import { developmentServer } from "./vite.config";

test("development serves live modules on the desktop origin and proxies sign-in with the API", () => {
  expect(developmentServer()).toMatchObject({
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:7777", "/auth": "http://127.0.0.1:7777" },
  });
});

test("development proxies the API and sign-in to the selected daemon port", () => {
  expect(developmentServer("7782").proxy).toEqual({
    "/api": "http://127.0.0.1:7782",
    "/auth": "http://127.0.0.1:7782",
  });
});

test("development rejects invalid daemon ports", () => {
  for (const port of ["", "0", "-1", "65536", "7782.5", "invalid"]) {
    expect(() => developmentServer(port)).toThrow("ARISE_PORT must be a port from 1 to 65535");
  }
});

test("desktop development starts Vite instead of building a static dashboard", async () => {
  const desktop = await Bun.file(new URL("../desktop/package.json", import.meta.url)).json();
  const development = await Bun.file(new URL("../desktop/src-tauri/tauri.dev.json", import.meta.url)).json();
  expect(desktop.scripts.dev).toBe("tauri dev --config src-tauri/tauri.dev.json");
  expect(development.identifier).toBe("dev.arise.desktop.dev");
  expect(development.productName).toBe("Arise Dev");
  expect(development.build).toEqual({
    devUrl: "http://127.0.0.1:5173",
    beforeDevCommand: "bun run --filter @arise/dashboard dev",
  });
});
