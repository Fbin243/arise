import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

export async function desktopStartupHtml(): Promise<string> {
  const desktop = new URL("../desktop/", import.meta.url);
  const html = await readFile(new URL("web/index.html", desktop), "utf8");
  const stylesheet = `/@fs/${fileURLToPath(new URL("web/style.css", desktop))}`;
  const script = `/@fs/${fileURLToPath(new URL("src/main.ts", desktop))}`;
  return html.replace('href="style.css"', `href="${stylesheet}"`).replace('src="main.js"', `src="${script}"`);
}

export function desktopStartup(): Plugin {
  return {
    name: "arise-desktop-startup",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/desktop-startup.html", (_request, response, next) => {
        desktopStartupHtml()
          .then((html) => server.transformIndexHtml("/desktop-startup.html", html))
          .then((html) => {
            response.setHeader("Content-Type", "text/html; charset=utf-8");
            response.end(html);
          }, next);
      });
    },
  };
}
