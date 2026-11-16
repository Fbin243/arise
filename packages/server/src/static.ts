import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export function createStaticHandler(root: string): (path: string) => Promise<Response | null> {
  return async (path) => {
    const clean = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, "");
    const candidates = [join(root, clean), join(root, "index.html")];
    for (const file of candidates) {
      if (!file.startsWith(root)) continue;
      const s = await stat(file).catch(() => null);
      if (!s?.isFile()) continue;
      const body = await readFile(file);
      return new Response(body, { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" } });
    }
    return null;
  };
}
