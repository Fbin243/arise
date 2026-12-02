import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildE2eApp, copyE2eSource } from "./desktop-e2e-build.ts";
import { desktopE2eEnabled } from "./desktop-e2e-env.ts";

test.skipIf(!desktopE2eEnabled())(
  "build two isolated locally signed macOS desktop versions",
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-desktop-e2e-")));
    await Bun.write(join(import.meta.dir, "../local/desktop-e2e-path"), root);
    const source = join(root, "source");
    copyE2eSource(source);
    const first = await buildE2eApp(source, "1.2.0", root);
    const second = await buildE2eApp(source, "1.2.1", root);
    await Bun.write(join(root, "apps.json"), JSON.stringify({ first, second }));
    expect(first.buildId).not.toBe(second.buildId);
  },
  1800000,
);
