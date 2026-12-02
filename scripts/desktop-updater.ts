import { createHash, createPublicKey } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signManifest } from "../packages/server/src/upgrade/signing.ts";
import { isPrerelease, tagVersion } from "./release.ts";
import { type ReleasePublication, publicationFields } from "./release-publication.ts";
import { signTauriArtifact, tauriPublicKey, verifyTauriArtifact } from "./tauri-signing.ts";

interface Artifact {
  name: string;
  target: string;
  buildId: string;
  assetsHash: string;
  size: number;
  sha256: string;
}

interface Signer {
  privateKey: string;
  keyId: string;
  repository?: string;
  publication?: ReleasePublication;
}

function releaseBase(repository: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repository)) throw new Error("invalid updater repository");
  return `https://github.com/${repository}/releases`;
}

export function desktopUpdaterEndpoint(repository: string, channel: "stable" | "prerelease", tag?: string): string {
  const base = releaseBase(repository);
  if (channel === "stable" && tag === undefined) return `${base}/latest/download/latest.json`;
  if (tag === undefined || isPrerelease(tagVersion(tag)) !== (channel === "prerelease")) throw new Error("updater channel mismatch");
  return `${base}/download/${tag}/latest.json`;
}

function platformOf(artifact: Artifact): string | undefined {
  if (!["darwin-arm64", "linux-x64", "linux-arm64"].includes(artifact.target)) throw new Error("unsupported updater target");
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(artifact.name)) throw new Error("invalid updater artifact name");
  const [os, arch] = artifact.target.split("-");
  const nativeArch = arch === "x64" ? "x86_64" : "aarch64";
  if (artifact.name.endsWith(".app.tar.gz") && os === "darwin") return `${os}-${nativeArch}`;
  if (artifact.name.endsWith(".AppImage") && os === "linux") return `${os}-${nativeArch}-appimage`;
  if (artifact.name.endsWith(".deb") && os === "linux") return `${os}-${nativeArch}-deb`;
  if (!artifact.name.endsWith(".dmg") || os !== "darwin") throw new Error("updater format does not match target");
  return undefined;
}

function artifactSignature(dir: string, artifact: Artifact, privateKey: string, pin: string): string {
  const bytes = readFileSync(join(dir, artifact.name));
  if (bytes.length !== artifact.size || createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) {
    throw new Error("updater artifact changed after inventory validation");
  }
  const signature = signTauriArtifact(bytes, privateKey);
  if (!verifyTauriArtifact(bytes, signature, pin)) throw new Error("updater signature did not verify");
  return signature;
}

export function desktopUpdaterFiles(dir: string, tag: string, artifacts: readonly Artifact[], signer: Signer): Map<string, string> {
  const version = tagVersion(tag);
  const publication = publicationFields(signer.publication);
  const channel = isPrerelease(version) ? "prerelease" : "stable";
  if (signer.repository === undefined) throw new Error("desktop updater publication requires the release repository");
  const base = `${releaseBase(signer.repository)}/download/${tag}`;
  const channelEndpoint = desktopUpdaterEndpoint(signer.repository, channel, channel === "prerelease" ? tag : undefined);
  const publicKey = createPublicKey(signer.privateKey).export({ type: "spki", format: "der" }).toString("base64");
  const pin = tauriPublicKey(publicKey);
  const files = new Map<string, string>();
  const platforms: Record<string, object> = {};
  for (const artifact of artifacts) {
    const platform = platformOf(artifact);
    if (platform === undefined) continue;
    if (Object.hasOwn(platforms, platform)) throw new Error("duplicate updater platform");
    const signature = artifactSignature(dir, artifact, signer.privateKey, pin);
    files.set(`${artifact.name}.sig`, signature);
    platforms[platform] = {
      url: `${base}/${artifact.name}`,
      signature,
      buildId: artifact.buildId,
      assetsHash: artifact.assetsHash,
      sha256: artifact.sha256,
      size: artifact.size,
    };
  }
  if (Object.keys(platforms).length === 0) throw new Error("desktop release has no updater artifacts");
  const manifest = `${JSON.stringify({ version, ...publication, channel, channelEndpoint, platforms }, null, 2)}\n`;
  files.set("latest.json", manifest);
  files.set("latest.json.sig.json", signManifest(Buffer.from(manifest), signer.privateKey, signer.keyId));
  files.set("desktop-updater.pub", pin);
  for (const name of files.keys()) {
    if (existsSync(join(dir, name))) throw new Error("updater publication refuses preexisting output");
  }
  return files;
}

export function writeDesktopUpdater(dir: string, files: ReadonlyMap<string, string>): void {
  for (const [name, content] of files) writeFileSync(join(dir, name), content, { flag: "wx" });
}
