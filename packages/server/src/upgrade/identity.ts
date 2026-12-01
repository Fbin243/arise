import { randomUUID } from "node:crypto";
import { CONFIG_VERSION, SCHEMA_INDEX } from "@arise/core";
import { API_VERSION } from "@arise/sdk/plugin";
import pkg from "../../package.json" with { type: "json" };
import { SOURCE_BUILD, computeBuildId } from "./build-id.js";
import type { Installation } from "./installation.js";
import { UPGRADE_PROTOCOL_VERSION } from "./metadata.js";

export interface BuildIdentity {
  productVersion: string;
  apiVersion: number;
  configVersion: number;
  schemaIndex: number;
  buildId: string;
  assetsHash: string;
  upgradeProtocolVersion: number;
}

export interface Identity extends BuildIdentity {
  bootId: string;
  installation: Installation;
}

export function buildIdentity(assetsHash: string | undefined, productVersion: string = pkg.version): BuildIdentity {
  const hash = assetsHash ?? SOURCE_BUILD;
  return {
    productVersion,
    apiVersion: API_VERSION,
    configVersion: CONFIG_VERSION,
    schemaIndex: SCHEMA_INDEX,
    buildId: assetsHash === undefined ? SOURCE_BUILD : computeBuildId(productVersion, hash),
    assetsHash: hash,
    upgradeProtocolVersion: UPGRADE_PROTOCOL_VERSION,
  };
}

export function createIdentity(assetsHash: string | undefined, installation: Installation, bootId: string = randomUUID()): Identity {
  return { ...buildIdentity(assetsHash), bootId, installation };
}
