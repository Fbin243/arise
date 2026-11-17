import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { makeHarness } from "./harness.js";
import { decideMerge } from "../packages/builtins/src/github/policy.js";
import { eventsFromSnapshot, hintOf } from "../packages/builtins/src/github/events.js";
import { githubHooks, signatureOf, verifySignature } from "../packages/builtins/src/github/hooks.js";
import { GithubConfigSchema } from "../packages/builtins/src/github/config.js";
import { createFakeGithub } from "./harness.js";

const cfg = GithubConfigSchema.parse({}).merge;
const ok = { ciGreen: true, reviewApproved: true, verifyPassed: true, changedFiles: [{ path: "src/a.ts", additions: 10, deletions: 2 }] };

describe("merge policy", () => {
  it("allows a clean change", () => expect(decideMerge(ok, cfg).allow).toBe(true));
  it("blocks protected paths and big diffs", () => {
    expect(decideMerge({ ...ok, changedFiles: [{ path: ".github/workflows/x.yml", additions: 1, deletions: 0 }] }, cfg).allow).toBe(false);
    expect(decideMerge({ ...ok, changedFiles: [{ path: "a.ts", additions: 500, deletions: 0 }] }, cfg).allow).toBe(false);
  });
  it("honours requireReview, requireVerify and auto", () => {
    expect(decideMerge({ ...ok, reviewApproved: false }, cfg).allow).toBe(false);
    expect(decideMerge({ ...ok, reviewApproved: false }, { ...cfg, requireReview: false }).allow).toBe(true);
    expect(decideMerge({ ...ok, verifyPassed: false }, { ...cfg, requireVerify: false }).allow).toBe(true);
    expect(decideMerge(ok, { ...cfg, auto: false })).toEqual({ allow: false, reasons: ["auto-merge disabled"] });
  });
});

describe("snapshot events", () => {
  const snap = createFakeGithub().pr;
  it("maps snapshots to idempotent events", () => {
    expect(eventsFromSnapshot("o/p", snap, false)).toEqual([]);
    const green = eventsFromSnapshot("o/p", { ...snap, ciState: "success" }, false);
    expect(green[0]).toMatchObject({
      name: "github.ci.finished",
      payload: { state: "success", pr: 1, repo: "o/p" },
      key: "o/p#1@sha1:success",
    });
    const names = eventsFromSnapshot(
      "o/p",
      { ...snap, ciState: "failure", changesRequested: true, conflict: true, merged: true },
      false,
    ).map((e) => e.name);
    expect(names).toEqual(["github.ci.finished", "github.review.changes", "github.pr.conflict", "github.pr.merged"]);
    expect(eventsFromSnapshot("o/p", { ...snap, ciState: "none" }, true)).toHaveLength(1);
  });
  it("derives status hints", () => {
    expect(hintOf({ ...snap, ciState: "success", approved: true })).toEqual({ status: "mergeable", lane: "ready" });
    expect(hintOf({ ...snap, ciState: "failure" })).toEqual({ status: "ci_failed", lane: "waiting" });
  });
});

describe("github webhook provider", () => {
  it("verifies signatures with hmac sha256", async () => {
    const raw = '{"a":1}';
    const good = signatureOf("s3cret", raw);
    expect(good).toBe(`sha256=${createHmac("sha256", "s3cret").update(raw).digest("hex")}`);
    expect(await verifySignature({ headers: { "x-hub-signature-256": good }, raw, secret: "s3cret" })).toBe(true);
    expect(await verifySignature({ headers: { "x-hub-signature-256": good }, raw, secret: "other" })).toBe(false);
    expect(await verifySignature({ headers: {}, raw, secret: "s3cret" })).toBe(false);
    expect(await verifySignature({ headers: { "x-hub-signature-256": good }, raw, secret: undefined })).toBe(false);
  });

  it("maps check events of a registered repo to github events", async () => {
    const gh = createFakeGithub();
    gh.pr.ciState = "success";
    const provider = githubHooks(() => gh.client);
    const parsed = await provider.parse(
      {
        headers: { "x-github-event": "check_suite", "x-github-delivery": "d1" },
        raw: "",
        secret: undefined,
        payload: { repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } },
      },
      { config: GithubConfigSchema.parse({}), env: () => "t", repos: () => [{ id: "r", path: "/repo", name: "proj" }] },
    );
    expect(parsed).toMatchObject({ deliveryId: "d1", repoPath: "/repo" });
    expect(parsed.events.map((e) => e.name)).toEqual(["github.ci.finished"]);
    const none = await provider.parse(
      { headers: { "x-github-event": "check_suite" }, raw: "", secret: undefined, payload: { repository: { full_name: "x/y" } } },
      { config: GithubConfigSchema.parse({}), env: () => "t", repos: () => [{ id: "r", path: "/repo", name: "proj" }] },
    );
    expect(none.events).toEqual([]);
  });
});

describe("webhook delivery completes a waiting quest", () => {
  it("a signed check_suite delivery emits github.ci.finished and merges", async () => {
    const { handleHook } = await import("@arise/server");
    process.env.ARISE_WEBHOOK_SECRET = "hooksecret";
    const h = await makeHarness();
    const id = await h.questId();
    expect(h.status(id).ci).toBe("wait");
    h.gh.pr.ciState = "success";
    const raw = JSON.stringify({ repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } });
    const headers = {
      "x-github-event": "check_suite",
      "x-github-delivery": "dlv-1",
      "x-hub-signature-256": signatureOf("hooksecret", raw),
    };
    const bad = await handleHook(h.engine, "github", { ...headers, "x-hub-signature-256": "sha256=00" }, raw);
    expect(bad.status).toBe(401);
    const r = await handleHook(h.engine, "github", headers, raw, { wait: true });
    expect(r).toMatchObject({ status: 200, outcome: "ok", events: 1 });
    await h.settle();
    expect(h.status(id).merge).toBe("success");
    expect(h.engine.view(h.engine.store.mustQuest(id)).status).toBe("cleared");
    const dup = await handleHook(h.engine, "github", headers, raw, { wait: true });
    expect(dup.outcome).toBe("duplicate");
  });
});
