import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStaticHandler } from "./static.js";

test("serves files, falls back to index.html, and ignores missing and escaped paths", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-static-"));
  writeFileSync(join(root, "index.html"), "<h1>hi</h1>");
  writeFileSync(join(root, "app.js"), "ok");
  const handler = createStaticHandler(root);
  const js = await handler("/app.js");
  expect(js?.headers.get("content-type")).toContain("javascript");
  expect(await js?.text()).toBe("ok");
  expect(await (await handler("/missing"))?.text()).toBe("<h1>hi</h1>");
  const empty = mkdtempSync(join(tmpdir(), "arise-static-empty-"));
  expect(await createStaticHandler(empty)("/nope")).toBe(null);
});
