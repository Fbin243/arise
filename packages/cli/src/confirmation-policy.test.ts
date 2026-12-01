import { expect, test } from "bun:test";
import { confirmationClass, ownerOperations } from "./confirmation-policy.js";

test("every owner operation is explicit while credentials, pack trust and unknown operations fail closed", () => {
  for (const operation of ownerOperations) expect(confirmationClass(operation)).toBe("owner");
  for (const operation of [
    "doctor",
    "doctor_scan",
    "doctor_get",
    "routeTest",
    "route_test",
    "pack_inspect",
    "pack_update_review",
    "pack_restore_review",
  ])
    expect(confirmationClass(operation)).toBe("routine");
  for (const operation of [
    "connectKey",
    "completeOauth",
    "startOauth",
    "installPack",
    "publishPack",
    "removePack",
    "owner_policy_grant",
    "*",
    "unknown",
  ])
    expect(confirmationClass(operation)).toBe("sensitive");
});
