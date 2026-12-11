import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export async function startScrollLayerFixture() {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    appType: "custom",
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use((request, response, next) => {
    if (request.url?.split("?")[0] !== "/") return next();
    response.setHeader("Content-Type", "text/html");
    server.transformIndexHtml("/", '<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module" src="/browser/fixtures/scroll-layers.tsx"></script></body></html>')
      .then((html) => response.end(html))
      .catch(next);
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) {
    await server.close();
    throw new Error("Missing scroll fixture URL");
  }
  return { url, stop: () => server.close() };
}
