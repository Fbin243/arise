import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Rig, type SampleRemote, E2E_TIMEOUT_MS, bootExample, installPack, packSource } from "./examples-support.js";

const NAMES = ["support-triage", "data-report", "research", "general"] as const;
const rigs: Rig[] = [];
afterEach(() => {
  for (const rig of rigs.splice(0)) rig.close();
});

async function fresh(remote?: SampleRemote): Promise<Rig> {
  const rig = await bootExample({
    example: "fresh",
    runtimes: [],
    env: {},
    packs: [...NAMES],
    ...(remote === undefined ? {} : { remote }),
  });
  rigs.push(rig);
  return rig;
}

describe("the sample packs on a fresh machine", () => {
  test(
    "verify catches a tampered file and restore replays the locked commit",
    async () => {
      const rig = await fresh();
      const verify = async () =>
        (
          (await (await fetch(`${rig.url}/api/packs/verify`, { headers: { authorization: "Bearer example-api-token" } })).json()) as {
            results: { id: string; ok: boolean }[];
          }
        ).results;
      expect((await verify()).every((r) => r.ok)).toBe(true);
      const dir = join(rig.home, "packs", "arise-examples", "data-report", "1.0.2");
      const file = join(dir, "scripts", "email-send.py");
      chmodSync(file, 0o644);
      writeFileSync(file, "print('tampered')\n");
      expect((await verify()).filter((r) => !r.ok).map((r) => r.id)).toEqual(["arise-examples/data-report"]);
      expect(rig.engine.reloadAll().join("\n")).toContain("differs from the locked");
      rmSync(dir, { recursive: true, force: true });
      const inspected = (await (await rig.post("/api/packs/restore", {})).json()) as {
        token: string;
        packs: { id: string; commit: string }[];
      };
      expect(inspected.packs.map((p) => p.id)).toEqual(["arise-examples/data-report"]);
      const done = await rig.post("/api/packs/install", { token: inspected.token, confirm: inspected.token });
      expect(done.status).toBe(200);
      expect(existsSync(file)).toBe(true);
      expect((await verify()).every((r) => r.ok)).toBe(true);
      expect(rig.engine.reloadAll()).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "removing a pack removes its entries, and installing it again brings them back",
    async () => {
      const rig = await fresh();
      expect(
        (
          await fetch(`${rig.url}/api/packs/arise-examples/research`, {
            method: "DELETE",
            headers: { authorization: "Bearer example-api-token" },
          })
        ).status,
      ).toBe(200);
      expect(rig.engine.config.base.pipeline.registries.pipelines.has("research")).toBe(false);
      await installPack(rig.url, packSource("research"));
      expect(rig.engine.config.base.pipeline.registries.pipelines.has("research")).toBe(true);
    },
    E2E_TIMEOUT_MS,
  );
});
