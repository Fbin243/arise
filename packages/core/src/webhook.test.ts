import { expect, test } from "bun:test";
import { filterMatches, hmacHeader, lookup, mapPayload, renderBraces, verifyHmac, viewVars, webhookViewOf } from "./webhook.js";

const view = { payload: { action: "opened", pr: { number: 7 } }, headers: { "x-event": "pull_request" }, repo: "proj" };

test("signs and verifies hmac headers", () => {
  const given = hmacHeader("s", "body", "sha256=");
  expect(given.startsWith("sha256=")).toBe(true);
  expect(verifyHmac("s", "body", given, "sha256=")).toBe(true);
  expect(verifyHmac("s", "body", "sha256=bad", "sha256=")).toBe(false);
  expect(verifyHmac(undefined, "body", given, "sha256=")).toBe(false);
  expect(verifyHmac("s", "body", undefined, "sha256=")).toBe(false);
});

test("looks up payload fields, headers and repo", () => {
  expect(lookup(view, "action")).toBe("opened");
  expect(lookup(view, "pr.number")).toBe(7);
  expect(lookup(view, "headers.x-event")).toBe("pull_request");
  expect(lookup(view, "repo")).toBe("proj");
  expect(filterMatches({ action: "opened", "pr.number": 7 }, view)).toBe(true);
  expect(filterMatches({ action: "closed" }, view)).toBe(false);
  expect(mapPayload({ n: "pr.number", who: "repo" }, view)).toEqual({ n: 7, who: "proj" });
  expect(viewVars(view)["repo"]).toBe("proj");
});

test("renders brace and double-brace paths", () => {
  expect(renderBraces("PR {pr.number} on {repo} ({missing})", view)).toBe("PR 7 on proj ({missing})");
});

test("webhookViewOf unwraps a stored delivery and falls back to a flat payload", () => {
  expect(webhookViewOf({ payload: null, headers: { a: "1", b: 2 }, raw: "x", repo: "proj" })).toEqual({
    payload: null,
    headers: { a: "1" },
    repo: "proj",
  });
  expect(webhookViewOf({ payload: { n: 1 }, headers: {} })).toEqual({ payload: { n: 1 }, headers: {}, repo: "" });
  expect(webhookViewOf({ action: "x", repo: "r" })).toEqual({ payload: { action: "x", repo: "r" }, headers: {}, repo: "r" });
});
