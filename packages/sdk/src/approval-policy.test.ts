import { expect, test } from "bun:test";
import { ApprovalPolicySchema, AUTOMATION_OPERATIONS, approvalOperation } from "./approval-policy.js";

test("automation defaults to empty and rejects sensitive, unknown and malformed permissions", () => {
  expect(ApprovalPolicySchema.parse({})).toEqual({ allow: [] });
  for (const operation of AUTOMATION_OPERATIONS) {
    expect(ApprovalPolicySchema.parse({ allow: [operation] }).allow).toEqual([operation]);
    expect(approvalOperation(operation).kind).toBe("eligible");
  }
  for (const operation of ["provider_connect", "pack_install", "config_replace", "quest_delete", "*", "future_operation"]) {
    expect(ApprovalPolicySchema.safeParse({ allow: [operation] }).success).toBe(false);
    expect(approvalOperation(operation).kind).toBe("mandatory");
  }
  expect(ApprovalPolicySchema.safeParse({ allow: "request_submit" }).success).toBe(false);
  expect(ApprovalPolicySchema.safeParse({ allow: [], enabled: true }).success).toBe(false);
});

test("direct commands and API aliases share canonical effect classifications", () => {
  expect(approvalOperation("start")).toEqual(approvalOperation("request_submit"));
  expect(approvalOperation("retryStep")).toEqual(approvalOperation("quest_retry_step"));
  expect(approvalOperation("testScript").kind).toBe("eligible");
  expect(approvalOperation("doctor_scan").kind).toBe("eligible");
  for (const operation of ["doctor", "routeTest", "inspectPack", "addRepo", "script_validate"]) {
    expect(approvalOperation(operation).kind).toBe("routine");
  }
});
