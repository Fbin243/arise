import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

function rawKey(publicKey: string): Buffer {
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("updater signing requires Ed25519");
  const jwk = key.export({ format: "jwk" });
  if (jwk.x === undefined) throw new Error("updater public key has no coordinates");
  const raw = Buffer.from(jwk.x, "base64url");
  if (raw.length !== 32) throw new Error("invalid updater public key");
  return raw;
}

export function tauriPublicKey(publicKey: string): string {
  const raw = rawKey(publicKey);
  const id = createHash("sha256").update(raw).digest().subarray(0, 8);
  const packet = Buffer.concat([Buffer.from("Ed"), id, raw]);
  return Buffer.from(`untrusted comment: arise release updater public key\n${packet.toString("base64")}\n`).toString("base64");
}

export function signTauriArtifact(bytes: Uint8Array, privateKey: string): string {
  const secret = createPrivateKey(privateKey);
  const publicKey = createPublicKey(secret).export({ type: "spki", format: "der" }).toString("base64");
  const packet = decodePublicKey(tauriPublicKey(publicKey));
  const digest = createHash("blake2b512").update(bytes).digest();
  const signature = sign(null, digest, secret);
  const comment = "arise updater artifact";
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), secret);
  const signed = Buffer.concat([Buffer.from("ED"), packet.subarray(2, 10), signature]);
  return Buffer.from(
    `untrusted comment: arise release updater signature\n${signed.toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`,
  ).toString("base64");
}

function decodePublicKey(encoded: string): Buffer {
  const lines = Buffer.from(encoded, "base64").toString("utf8").trimEnd().split("\n");
  const packet = Buffer.from(lines[1] ?? "", "base64");
  if (lines.length !== 2 || !lines[0]?.startsWith("untrusted comment: ") || packet.length !== 42) {
    throw new Error("invalid updater public key envelope");
  }
  if (packet.subarray(0, 2).toString() !== "Ed") throw new Error("invalid updater key algorithm");
  return packet;
}

export function verifyTauriArtifact(bytes: Uint8Array, encoded: string, publicKey: string): boolean {
  try {
    const key = decodePublicKey(publicKey);
    const lines = Buffer.from(encoded, "base64").toString("utf8").trimEnd().split("\n");
    if (lines.length !== 4 || !lines[0]?.startsWith("untrusted comment: ") || !lines[2]?.startsWith("trusted comment: ")) return false;
    const packet = Buffer.from(lines[1] ?? "", "base64");
    const global = Buffer.from(lines[3] ?? "", "base64");
    if (packet.length !== 74 || global.length !== 64 || packet.subarray(0, 2).toString() !== "ED") return false;
    if (!packet.subarray(2, 10).equals(key.subarray(2, 10))) return false;
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]);
    const verifier = createPublicKey({ key: spki, format: "der", type: "spki" });
    const signature = packet.subarray(10);
    const digest = createHash("blake2b512").update(bytes).digest();
    return (
      verify(null, digest, verifier, signature) &&
      verify(null, Buffer.concat([signature, Buffer.from(lines[2].slice(17))]), verifier, global)
    );
  } catch {
    return false;
  }
}
