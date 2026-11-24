import { expect, test } from "bun:test";
import { hmacHeader, verifyHmac } from "./webhook.js";

test("signs and verifies hmac headers", () => {
  const given = hmacHeader("s", "body", "sha256=");
  expect(given.startsWith("sha256=")).toBe(true);
  expect(verifyHmac("s", "body", given, "sha256=")).toBe(true);
  expect(verifyHmac("s", "body", "sha256=bad", "sha256=")).toBe(false);
  expect(verifyHmac(undefined, "body", given, "sha256=")).toBe(false);
  expect(verifyHmac("", "body", given, "sha256=")).toBe(false);
  expect(verifyHmac("s", "body", undefined, "sha256=")).toBe(false);
});
