import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectService } from "../opencode-client.js";
import { createScratchDirs } from "../scratch-dirs.js";
import { OPENCODE_VERSION } from "./policy.js";
import { fixtureBinary, startFixtureService } from "./service-fixture.js";

const { binary, available } = await fixtureBinary(process.env);

test.skipIf(!available)(
  "the pinned OpenCode service retains deleted locations until explicitly evicted",
  async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "arise-location-"));
    const home = join(root, "home");
    const scratch = join(root, "scratch");
    const live = join(root, "live");
    for (const directory of [home, scratch, live]) mkdirSync(directory);
    try {
      const { client, stop } = await startFixtureService(binary, root, home, process.env);
      try {
        expect((await client.server.info()).version).toBe(OPENCODE_VERSION);
        await client.location.get({ location: { directory: scratch } });
        await client.location.get({ location: { directory: live } });
        rmSync(scratch, { recursive: true });
        expect(await client.debug.location.list()).toContainEqual({ directory: scratch });
        await expect(client.location.reload()).rejects.toThrow(`FileSystem.DirectoryNotFoundError: Directory not found: ${scratch}`);
        await client.debug.location.evict({ location: { directory: scratch } });
        const remaining = await client.debug.location.list();
        expect(remaining).not.toContainEqual({ directory: scratch });
        expect(remaining).toContainEqual({ directory: live });
        expect(existsSync(scratch)).toBe(false);
        await client.location.reload();
      } finally {
        await stop();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30000,
);

test.skipIf(!available)(
  "scratch cleanup evicts its OpenCode location and preserves session history and other locations",
  async () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "arise-location-"));
    const home = join(root, "home");
    const scratch = join(root, "scratch");
    const live = join(root, "live");
    for (const directory of [home, scratch, live]) mkdirSync(directory);
    try {
      const installDir = join(home, ".local/share/arise/runtime");
      mkdirSync(installDir, { recursive: true });
      symlinkSync(binary, join(installDir, "opencode"));
      const client = await connectService({
        root: join(root, "runtime"),
        env: { HOME: home, PATH: process.env["PATH"] },
        lookup: () => undefined,
        warn: () => undefined,
      });
      try {
        expect((await client.server.info()).version).toBe(OPENCODE_VERSION);
        const session = await client.session.create({ title: "scratch quest", location: { directory: scratch } });
        await client.location.get({ location: { directory: scratch } });
        await client.location.get({ location: { directory: live } });
        const dirs = createScratchDirs(client.evictLocation);
        await dirs.remove(scratch);
        const remaining = await client.debug.location.list();
        expect(remaining).not.toContainEqual({ directory: scratch });
        expect(remaining).toContainEqual({ directory: live });
        expect(existsSync(scratch)).toBe(false);
        await client.location.reload();
        expect((await client.session.get({ sessionID: session.id })).title).toBe("scratch quest");
      } finally {
        await client.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30000,
);
