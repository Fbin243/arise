import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Rig, type SampleRemote, E2E_TIMEOUT_MS, PACKS_ROOT, bootExample, installPack, packSource } from "./examples-support.js";
import { hashTree } from "../packages/server/src/packs/tree.js";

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
    "install the same way twice: identical lock, trees equal to the sources, pack ids, namespaced registries",
    async () => {
      const a = await fresh();
      const aRemote = a.engine.packOptions.githubBase ?? "";
      const b = await fresh({ base: aRemote, commit: "" });
      const lock = readFileSync(join(a.home, "packs.lock"), "utf8");
      expect(lock).toBe(readFileSync(join(b.home, "packs.lock"), "utf8"));
      const parsed = JSON.parse(lock) as { packs: Record<string, { version: string; hash: string; commit: string; source: string }> };
      expect(Object.keys(parsed.packs)).toEqual([
        "arise-examples/data-report",
        "arise-examples/general",
        "arise-examples/research",
        "arise-examples/support-triage",
      ]);
      for (const name of NAMES) {
        const entry = parsed.packs[`arise-examples/${name}`];
        expect(entry?.version).toBe("1.0.2");
        expect(entry?.source).toBe(packSource(name));
        expect(entry?.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(entry?.hash).toBe(hashTree(join(PACKS_ROOT, name)));
      }
      const registries = a.engine.config.base.pipeline.registries;
      expect([...registries.pipelines.keys()].filter((id) => id.startsWith("arise-examples/")).sort()).toEqual([
        "arise-examples/data-report:sales-report",
        "arise-examples/general:general",
        "arise-examples/research:research",
        "arise-examples/research:research-topic",
        "arise-examples/research:synthesis",
        "arise-examples/support-triage:ticket-triage",
      ]);
      expect(a.engine.config.baseProblems).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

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
