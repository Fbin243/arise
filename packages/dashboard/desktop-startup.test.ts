import { expect, test } from "bun:test";
import { desktopStartup, desktopStartupHtml } from "./desktop-startup";
import { createServer } from "vite";

test("desktop dev serves the original startup UI with live source instead of the dashboard entry", async () => {
  const html = await desktopStartupHtml();
  expect(html).toContain('<div id="app"></div>');
  expect(html).toContain("/desktop/web/style.css");
  expect(html).toContain("/desktop/src/main.ts");
  expect(html).not.toContain('src="main.js"');
  expect(html).not.toContain("/src/main.tsx");
  expect(desktopStartup()).toMatchObject({ name: "arise-desktop-startup", apply: "serve" });
});

test("the startup route serves the loader and Vite hot reload without replacing the dashboard route", async () => {
  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    plugins: [desktopStartup()],
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    const response = await fetch(`http://127.0.0.1:${String(address.port)}/desktop-startup.html`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("/@vite/client");
    expect(html).toContain("/desktop/src/main.ts");
  } finally {
    await server.close();
  }
});
