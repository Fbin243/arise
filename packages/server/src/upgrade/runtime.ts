import { homedir } from "node:os";
import { embeddedAssetsHash, runtimeKind } from "../boot/assets.js";
import { bootConfig, readProcessEnv } from "../boot/env.js";
import { type Identity, createIdentity } from "./identity.js";
import { detectInstallation } from "./installation.js";

let cached: Identity | undefined;

export function processIdentity(parentPid?: number): Identity {
  cached ??= createIdentity(
    embeddedAssetsHash(),
    detectInstallation({
      runtime: runtimeKind(),
      execPath: process.execPath,
      parentPid,
      homeDir: homedir(),
      platform: process.platform,
      arch: process.arch,
      uid: process.getuid?.(),
      desktopHome: bootConfig(readProcessEnv()).home,
    }),
  );
  return cached;
}
