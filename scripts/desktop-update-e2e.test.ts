import { expect, test } from "bun:test";
import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { computeBuildId } from "../packages/server/src/upgrade/build-id.ts";
import { desktopE2eEnabled } from "./desktop-e2e-env.ts";
import { api, launch, record, restartRecovery, seed, stop, testApp, text, until } from "./desktop-e2e-runtime.ts";
import { signTauriArtifact, tauriPublicKey } from "./tauri-signing.ts";

const enabled = desktopE2eEnabled();

test.skipIf(!enabled)(
  "locally signed macOS upgrade, prompt preservation, rollback and tampering rejection",
  async () => {
    const root = realpathSync(readFileSync(resolve(import.meta.dir, "../local/desktop-e2e-path"), "utf8").trim());
    const apps = record(JSON.parse(readFileSync(join(root, "apps.json"), "utf8")));
    const first = testApp(apps["first"]);
    const second = testApp(apps["second"]);
    const archive = join(root, "candidate.tar.gz");
    const tar = Bun.spawnSync(["/usr/bin/tar", "--disable-copyfile", "-czf", archive, "-C", resolve(second.app, ".."), "Arise.app"]);
    expect(tar.exitCode).toBe(0);
    const bytes = readFileSync(archive);
    const keys = generateKeyPairSync("ed25519");
    const otherKey = generateKeyPairSync("ed25519").privateKey;
    const privateKey = keys.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const pin = tauriPublicKey(keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"));
    let mode = "success";
    let base = "";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        const assetsHash = mode === "rollback" ? "0".repeat(16) : second.assetsHash;
        const metadata = Buffer.from(
          JSON.stringify({
            version: second.version,
            notes: "Local signed test release",
            pub_date: new Date(0).toISOString(),
            channel: "stable",
            platforms: {
              "darwin-aarch64": {
                url: `${base}/download/v${second.version}/Arise.app.tar.gz`,
                signature: signTauriArtifact(bytes, privateKey),
                buildId: computeBuildId(second.version, assetsHash),
                assetsHash,
                sha256: createHash("sha256").update(bytes).digest("hex"),
                size: bytes.length,
              },
            },
          }),
        );
        if (path.endsWith("/latest.json")) {
          metadataCache = metadata;
          return new Response(metadata);
        }
        if (path.endsWith("/latest.json.sig.json"))
          return Response.json({
            algorithm: "ed25519",
            signature: sign(null, metadataCache, mode === "wrong-key" ? otherKey : keys.privateKey).toString("base64"),
          });
        if (path.endsWith("/Arise.app.tar.gz")) return new Response(mode === "tamper" ? Buffer.alloc(bytes.length) : bytes);
        return new Response("not found", { status: 404 });
      },
    });
    let metadataCache = Buffer.alloc(0);
    base = `http://127.0.0.1:${String(server.port)}/releases`;
    try {
      for (const scenario of ["success", "rollback", "crash", "tamper", "wrong-key"]) {
        mode = scenario;
        const directory = mkdtempSync(join(root, `${scenario}-`));
        const run = await launch({ root: directory, app: first, release: base, pin, crash: scenario === "crash" });
        try {
          expect(record(record(await api(run, "version"))["installation"])["canApply"]).toBe(true);
          const id = await seed(run);
          if (scenario === "tamper" || scenario === "wrong-key") {
            const failure = await until(
              async () =>
                Bun.file(join(run.home, "e2e-error.txt"))
                  .exists()
                  .then(async (exists) => (exists ? Bun.file(join(run.home, "e2e-error.txt")).text() : undefined)),
              "tampered package rejection",
            );
            expect(failure).toMatch(/hash|signature|size/);
            expect(await Bun.file(join(run.home, "state/desktop-upgrade.json")).exists()).toBe(false);
            const installedHash = createHash("sha256")
              .update(readFileSync(join(directory, "Arise.app/Contents/MacOS/arise")))
              .digest("hex");
            const originalHash = createHash("sha256")
              .update(readFileSync(join(first.app, "Contents/MacOS/arise")))
              .digest("hex");
            expect(installedHash).toBe(originalHash);
            await Bun.write(
              join(directory, "evidence.json"),
              JSON.stringify({ scenario, failure, unchangedVersion: first.version, installedHash }, null, 2),
            );
            continue;
          }
          if (scenario === "crash") {
            await until(async () => {
              const file = Bun.file(join(run.home, "state/desktop-upgrade.json"));
              if (!(await file.exists())) return;
              const plan = record(await file.json());
              if (!(await Bun.file(join(text(plan["work"]), "spawn-crash-injected")).exists())) return;
              expect(plan["candidatePid"]).toBeNull();
              return true;
            }, "helper crash before durable candidate acknowledgement");
            await restartRecovery(run);
          }
          const expected = scenario === "success" ? "committed" : "rolled-back";
          const journal = await until(
            async () => {
              const failure = Bun.file(join(run.home, "e2e-error.txt"));
              if (await failure.exists()) throw new Error(await failure.text());
              const file = Bun.file(join(run.home, "state/desktop-upgrade.json"));
              if (!(await file.exists())) return;
              const plan = record(await file.json());
              if (plan["phase"] === "recovery-required" || (plan["phase"] === "rolled-back" && expected === "committed")) {
                throw new Error(`Unexpected ${String(plan["phase"])}: ${String(plan["error"])}; ${String(plan["work"])}`);
              }
              return plan["phase"] === expected
                ? { phase: text(plan["phase"]), work: text(plan["work"]), nonce: text(plan["nonce"]) }
                : undefined;
            },
            `${scenario} durable outcome`,
            180000,
          );
          expect(journal.phase).toBe(expected);
          const identity = record(await api(run, "version"));
          expect(identity).toMatchObject(
            scenario === "success"
              ? { productVersion: second.version, buildId: second.buildId }
              : { productVersion: first.version, buildId: first.buildId },
          );
          expect(await api(run, `quests/${id}`)).toMatchObject({ status: "awaiting_approval" });
          expect(await Bun.file(join(run.home, "backups/upgrades", journal.nonce, "COMPLETE")).exists()).toBe(true);
          await Bun.write(
            join(directory, "evidence.json"),
            JSON.stringify({ scenario, identity, quest: id, phase: journal.phase, work: journal.work }, null, 2),
          );
        } finally {
          await stop(run);
        }
      }
    } finally {
      await server.stop(true);
    }
  },
  600000,
);
