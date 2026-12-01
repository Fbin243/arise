import { ApiError, type ApiClient, unwrap } from "./api.js";
import type { SurfaceResponse } from "./surface-catalog.js";

export type UpgradeCapability =
  | { available: false; reason: string }
  | { available: true; identity: SurfaceResponse<"daemon_version">; applyReadiness: "requires-inspection" };

export async function upgradeCapability(api: ApiClient): Promise<UpgradeCapability> {
  const response = await api.api.version.$get();
  if (response.status === 404) return { available: false, reason: "Daemon has no mounted upgrade version contract" };
  if (!response.ok) await unwrap(response);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    return { available: false, reason: "Daemon has no JSON upgrade version contract" };
  }
  const identity = await unwrap(response);
  if (
    typeof identity !== "object" ||
    identity === null ||
    typeof identity.productVersion !== "string" ||
    typeof identity.buildId !== "string" ||
    typeof identity.bootId !== "string" ||
    identity.upgradeProtocolVersion !== 1
  ) {
    return { available: false, reason: "Daemon upgrade protocol is unsupported" };
  }
  return { available: true, identity, applyReadiness: "requires-inspection" };
}

export async function requireUpgradeCapability(api: ApiClient): Promise<void> {
  const capability = await upgradeCapability(api);
  if (!capability.available) {
    throw new ApiError(capability.reason, 501, [], { code: "upgrade-api-unavailable" });
  }
}
