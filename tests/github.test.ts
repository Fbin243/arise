import { describe, expect, it } from "bun:test";
import { Store } from "@arise/core";
import { createHmac } from "node:crypto";
import { DIRECT, makeHarness } from "./harness.js";
import { decideMerge } from "../packages/builtins/src/github/policy.js";
import { eventsFromSnapshot, hintOf, observeSnapshots } from "../packages/builtins/src/github/events.js";
import { githubHooks, signatureOf, verifySignature } from "../packages/builtins/src/github/hooks.js";
import { GithubConfigSchema } from "../packages/builtins/src/github/config.js";
import { createFakeGithub } from "./harness.js";
import {
  ciGreen,
  collectChecks,
  detailOf,
  effectiveCi,
  failedSummary,
  runState,
  suiteFailures,
  summarize,
  withEffectiveCi,
} from "../packages/builtins/src/github/checks.js";
import { PR_BODY_LIMIT, prBody } from "../packages/builtins/src/github/pr-body.js";

const cfg = GithubConfigSchema.parse({}).merge;
const ok = { ciGreen: true, reviewApproved: true, verifyPassed: true, changedFiles: [{ path: "src/a.ts", additions: 10, deletions: 2 }] };

describe("merge policy", () => {
  it("allows a clean change", () => expect(decideMerge(ok, cfg).allow).toBe(true));
  it("blocks protected paths and big diffs", () => {
    expect(decideMerge({ ...ok, changedFiles: [{ path: ".github/workflows/x.yml", additions: 1, deletions: 0 }] }, cfg).allow).toBe(false);
    expect(decideMerge({ ...ok, changedFiles: [{ path: "a.ts", additions: 500, deletions: 0 }] }, cfg).allow).toBe(false);
  });
  it("blocks while changes are requested", () => {
    expect(decideMerge({ ...ok, changesRequested: true }, cfg)).toEqual({ allow: false, reasons: ["changes requested"] });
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
  const completionEvents = ["github.checks.completed", "github.ci.finished"];
  const firstTime = "2026-12-03T10:00:00Z";
  const nextTime = "2026-12-03T10:01:00Z";

  it("maps snapshots to idempotent events", () => {
    expect(eventsFromSnapshot("o/p", snap, false)).toEqual([]);
    const green = eventsFromSnapshot("o/p", { ...snap, ciState: "success" }, false);
    expect(green[0]).toMatchObject({
      name: "github.checks.completed",
      payload: { state: "success", pr: 1, repo: "o/p" },
      key: "o/p#1@sha1:checks:success",
    });
    const names = eventsFromSnapshot(
      "o/p",
      { ...snap, ciState: "failure", changesRequested: true, conflict: true, merged: true },
      false,
    ).map((e) => e.name);
    expect(names).toEqual([
      "github.checks.completed",
      "github.ci.finished",
      "github.review.changes",
      "github.pr.conflict",
      "github.pr.merged",
    ]);
    expect(eventsFromSnapshot("o/p", { ...snap, ciState: "none" }, true)).toHaveLength(2);
  });

  for (const state of ["failure", "success"] as const) {
    it(`inserts both ${state} events once per completed attempt on the same head`, () => {
      const store = new Store();
      const check = { name: "test", id: 41, state, completedAt: firstTime };
      const observe = (completedAt: string) =>
        eventsFromSnapshot("o/p", { ...snap, ciState: state, checks: [{ ...check, completedAt }] }, false);
      try {
        for (const completedAt of [firstTime, nextTime]) {
          const events = observe(completedAt);
          expect(events.map((e) => e.name)).toEqual(completionEvents);
          for (const event of events) {
            expect(store.events.add({ ...event, source: "watcher" })).toMatchObject({
              name: event.name,
              key: event.key,
              payload: { repo: "o/p", pr: 1, sha: "sha1", state },
            });
          }
          for (const event of observe(completedAt)) {
            expect(store.events.add({ ...event, source: "webhook" })).toBeUndefined();
          }
        }
        for (const name of completionEvents) {
          const rows = store.events.bus([name], 0);
          expect(rows).toHaveLength(2);
          expect(new Set(rows.map((row) => row.key)).size).toBe(2);
        }
      } finally {
        store.close();
      }
    });
  }

  it("uses the latest matching completion and breaks timestamp ties by run ID, regardless of order", () => {
    const state = "failure" as const;
    const winner = { name: "test", id: 42, state, completedAt: nextTime };
    const checks = [
      { ...winner, id: 99, completedAt: firstTime },
      { ...winner, id: 41 },
      winner,
      { ...winner, id: 50, state: "success" as const, completedAt: "2026-12-03T10:02:00Z" },
      { ...winner, id: 51, state: "pending" as const, completedAt: "2026-12-03T10:02:00Z" },
    ];
    const keys = (items: typeof checks) => eventsFromSnapshot("o/p", { ...snap, ciState: state, checks: items }, false).map((e) => e.key);
    expect(keys(checks)).toEqual(keys([winner]));
    expect(keys(checks.toReversed())).toEqual(keys([winner]));
    expect(keys([{ ...winner, id: 41 }])).not.toEqual(keys([winner]));
    expect(keys([{ ...winner, completedAt: "invalid" }, winner])).toEqual(keys([winner]));
  });

  it("ignores newer non-required completions when required checks are configured", () => {
    const required = { name: "test", id: 41, state: "failure" as const, completedAt: firstTime };
    const unrelated = { ...required, name: "lint", id: 42, completedAt: nextTime };
    const onlyRequired = withEffectiveCi({ ...snap, checks: [required] }, ["test"]);
    const both = { ...snap, ciState: "failure" as const, checks: [required, unrelated] };
    const events = eventsFromSnapshot("o/p", onlyRequired, false);
    expect(eventsFromSnapshot("o/p", withEffectiveCi(both, ["test"]), false)).toEqual(events);
    expect(eventsFromSnapshot("o/p", withEffectiveCi(both, []), false).map((e) => e.key)).not.toEqual(events.map((e) => e.key));
  });

  it("keeps the per-head keys when no completed run identifies the outcome", () => {
    const failure = {
      ...snap,
      ciState: "failure" as const,
      checks: [
        { name: "status", state: "failure" as const },
        { name: "running", state: "pending" as const, id: 41, completedAt: null },
      ],
    };
    expect(eventsFromSnapshot("o/p", failure, false).map((e) => e.key)).toEqual(["o/p#1@sha1:checks:failure", "o/p#1@sha1:failure"]);
    expect(eventsFromSnapshot("o/p", { ...snap, ciState: "none" }, true).map((e) => e.key)).toEqual([
      "o/p#1@sha1:checks:success",
      "o/p#1@sha1:success",
    ]);
  });

  it("uses fallback keys even after recording an identified green completion", () => {
    const store = new Store();
    const green = {
      ...snap,
      ciState: "success" as const,
      checks: [{ name: "test", id: 41, state: "success" as const, completedAt: firstTime }],
    };
    for (const event of observeSnapshots()("o/p", green, true).events) store.addEvent({ ...event, source: "webhook" }, event.keyLabel);
    const eventKeys = (name: string, prefix: string, labels?: readonly string[]) => store.eventKeys(name, prefix, labels);
    const observe = observeSnapshots();
    const noChecks = { ...snap, ciState: "none" as const };
    const events = observe("o/p", noChecks, true, { eventKeys }).events;
    expect(events.map((event) => event.key)).toEqual(["o/p#1@sha1:checks:success", "o/p#1@sha1:success"]);
    for (const event of events) expect(store.events.add({ ...event, source: "webhook" })).toBeDefined();
    for (const event of observe("o/p", noChecks, true, { eventKeys }).events) {
      expect(store.events.add({ ...event, source: "watcher" })).toBeUndefined();
    }
    store.close();
  });

  it("restores only completions relevant to the current required checks after a cold start", () => {
    const store = new Store();
    const test = { name: "test", id: 41, state: "failure" as const, completedAt: firstTime };
    const lint = { ...test, name: "lint", id: 42, completedAt: nextTime };
    const failed = { ...snap, ciState: "failure" as const, checks: [test, lint] };
    const initial = observeSnapshots()("o/p", failed, false);
    for (const event of initial.events) store.addEvent({ ...event, source: "webhook" }, event.keyLabel);
    const eventKeys = (name: string, prefix: string, labels?: readonly string[]) => store.eventKeys(name, prefix, labels);
    const requiredChecks = ["test"];
    const context = { eventKeys, requiredChecks, saved: initial.state };
    const observed = observeSnapshots()("o/p", withEffectiveCi(failed, requiredChecks), false, context);
    expect(observed.events.map((event) => event.name)).toEqual(completionEvents);
    for (const event of observed.events) expect(store.addEvent({ ...event, source: "webhook" }, event.keyLabel)).toBeDefined();
    const retrying = { ...failed, checks: [test, { ...lint, id: 43, state: "pending" as const, completedAt: null }] };
    const expanded = ["test", "lint"];
    expect(observeSnapshots()("o/p", withEffectiveCi(retrying, expanded), false, { eventKeys, requiredChecks: expanded }).events).toEqual(
      [],
    );
    store.close();
  });

  it("keeps a saved completion watermark across observer recreation without suppressing other heads or outcomes", () => {
    const older = { name: "lint", id: 41, state: "failure" as const, completedAt: firstTime };
    const newer = { ...older, name: "test", id: 42, completedAt: nextTime };
    const failed = { ...snap, ciState: "failure" as const, checks: [older, newer] };
    const initial = observeSnapshots()("o/p", failed, false);
    const restored = observeSnapshots();
    const stale = { ...failed, checks: [older], changesRequested: true };
    const context = { saved: initial.state };
    expect(restored("o/p", stale, false, context).events.map((event) => event.name)).toEqual(["github.review.changes"]);
    expect(restored("o/p", { ...failed, checks: [] }, false).events.map((event) => event.key)).toEqual([
      "o/p#1@sha1:checks:failure",
      "o/p#1@sha1:failure",
    ]);
    expect(restored("o/p", { ...failed, headSha: "sha2", checks: [older] }, false, context).events).toHaveLength(2);
    const green = { ...failed, ciState: "success" as const, checks: [{ ...older, state: "success" as const }] };
    expect(restored("o/p", green, false).events).toHaveLength(2);
    expect(restored("o/p", failed, false).events).toEqual(initial.events);
  });

  it("restores the newest recorded completion for the requested head and outcome", () => {
    const stale = {
      ...snap,
      ciState: "failure" as const,
      checks: [{ name: "test", state: "failure" as const, id: 41, completedAt: nextTime }],
    };
    const prefix = "o/p#1@sha1:checks:failure:";
    const eventKeys = (name: string, requested: string) => {
      expect([name, requested]).toEqual(["github.checks.completed", prefix]);
      return [
        `${prefix}42:${Date.parse(nextTime)}`,
        `${prefix}99:${Date.parse(firstTime)}`,
        `${prefix}malformed`,
        `${prefix}${"9".repeat(309)}:0`,
        `o/p#1@sha2:checks:failure:49:${Date.parse(nextTime)}`,
      ];
    };
    const result = observeSnapshots()("o/p", stale, false, { eventKeys });
    expect(result.events).toEqual([]);
    expect(result.state).toMatchObject({ failure: { id: 42, time: Date.parse(nextTime) } });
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
        body: { repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } },
      },
      {
        config: GithubConfigSchema.parse({}),
        env: () => "t",
        repos: () => [{ id: "r", path: "/repo", name: "proj" }],
        warn: () => undefined,
      },
    );
    expect(parsed).toMatchObject({ deliveryId: "d1", repoPath: "/repo" });
    expect(parsed.events.map((e) => e.name)).toEqual(["github.checks.completed", "github.ci.finished"]);
    const none = await provider.parse(
      { headers: { "x-github-event": "check_suite" }, raw: "", secret: undefined, body: { repository: { full_name: "x/y" } } },
      {
        config: GithubConfigSchema.parse({}),
        env: () => "t",
        repos: () => [{ id: "r", path: "/repo", name: "proj" }],
        warn: () => undefined,
      },
    );
    expect(none.events).toEqual([]);
  });

  it("still maps a registered repo when slug lookup fails", async () => {
    const gh = createFakeGithub();
    gh.client.slugOf = () => Promise.reject(new Error("no git"));
    gh.pr.ciState = "success";
    const provider = githubHooks(() => gh.client);
    const warnings: string[] = [];
    const parsed = await provider.parse(
      {
        headers: { "x-github-event": "check_suite", "x-github-delivery": "d1" },
        raw: "",
        secret: undefined,
        body: { repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } },
      },
      {
        config: GithubConfigSchema.parse({}),
        env: () => "t",
        repos: () => [{ id: "r", path: "/repo", name: "proj" }],
        warn: (message) => {
          warnings.push(message);
        },
      },
    );
    expect(parsed.events).toEqual([]);
    expect(warnings.some((message) => message.includes("no git"))).toBe(true);
  });
});

describe("webhook delivery completes a waiting quest", () => {
  it.each([
    ["warm", false],
    ["restarted after poll", false],
    ["restarted after webhook", false],
    ["restarted after webhook", true],
  ] as const)("shares the completion watermark: %s (legacy status: %s)", async (mode, legacy) => {
    const { handleHook } = await import("@arise/server");
    process.env["ARISE_WEBHOOK_SECRET"] = "hooksecret";
    const h = await makeHarness({
      persistent: mode !== "warm",
      config: `${DIRECT}  github:\n    merge:\n      requiredChecks: [lint, test]\n`,
    });
    const id = await h.questId();
    const older = {
      name: "lint",
      state: "failure" as const,
      ...(legacy ? {} : { id: 41, completedAt: "2026-12-03T10:00:00Z" }),
    };
    const newer = { name: "test", state: "failure" as const, id: 42, completedAt: "2026-12-03T10:01:00Z" };
    const raw = JSON.stringify({ repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } });
    const hook = (delivery: string) =>
      handleHook(h.engine, "github", {
        headers: {
          "x-github-event": "check_suite",
          "x-github-delivery": delivery,
          "x-hub-signature-256": signatureOf("hooksecret", raw),
        },
        raw,
        wait: true,
      });
    const failures = () => h.engine.store.transitions.list(id).filter((t) => t.stepId === "ci" && t.event === "outcome:fail");
    h.gh.pr.ciState = "failure";
    h.gh.pr.checks = [older, newer];
    if (mode === "restarted after webhook") {
      expect(await hook("first-completion")).toMatchObject({ status: 200, events: 2 });
      await h.settle();
    } else {
      await h.pollNow();
    }
    expect(failures()).toHaveLength(1);

    if (mode !== "warm") h.restart();
    if (mode === "restarted after poll") {
      expect(h.engine.store.watches.byKey(`quest:${id}:ci`)?.state).toMatchObject({ completion: { failure: { id: 42 } } });
    }
    h.gh.pr.checks = [older, { ...newer, state: "pending", completedAt: null }];
    expect(await hook("retry-pending")).toMatchObject({ status: 200, events: 0 });
    await h.settle();
    expect(failures()).toHaveLength(1);
    expect(h.status(id)["ci"]).toBe("wait");

    h.gh.pr.checks = [older, { ...newer, completedAt: "2026-12-03T10:02:00Z" }];
    expect(await hook("retry-completed")).toMatchObject({ status: 200, events: 2 });
    await h.settle();
    expect(failures()).toHaveLength(2);
    await h.pollNow();
    expect(failures()).toHaveLength(2);
    expect(h.status(id)["ci"]).toBe("wait");
    h.engine.close();
  });

  it("a signed check_suite delivery emits github.ci.finished and merges", async () => {
    const { handleHook } = await import("@arise/server");
    process.env["ARISE_WEBHOOK_SECRET"] = "hooksecret";
    const h = await makeHarness();
    const id = await h.questId();
    expect(h.status(id)["ci"]).toBe("wait");
    h.gh.pr.ciState = "success";
    const raw = JSON.stringify({ repository: { full_name: "o/proj" }, check_suite: { pull_requests: [{ number: 1 }] } });
    const headers = {
      "x-github-event": "check_suite",
      "x-github-delivery": "dlv-1",
      "x-hub-signature-256": signatureOf("hooksecret", raw),
    };
    const bad = await handleHook(h.engine, "github", { headers: { ...headers, "x-hub-signature-256": "sha256=00" }, raw: raw });
    expect(bad.status).toBe(401);
    const r = await handleHook(h.engine, "github", { headers: headers, raw: raw, wait: true });
    expect(r).toMatchObject({ status: 200, outcome: "ok", events: 2 });
    await h.settle();
    expect(h.status(id)["merge"]).toBe("success");
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("cleared");
    const dup = await handleHook(h.engine, "github", { headers: headers, raw: raw, wait: true });
    expect(dup.outcome).toBe("duplicate");
  });
});

describe("check evaluation", () => {
  const checks = (...c: [string, "pending" | "success" | "failure"][]) => c.map(([name, state]) => ({ name, state }));
  it("treats unsuccessful conclusions as failures", () => {
    for (const conclusion of ["failure", "startup_failure", "action_required", "timed_out", "cancelled", null]) {
      expect(runState({ name: "x", status: "completed", conclusion })).toBe("failure");
    }
    for (const conclusion of ["success", "neutral", "skipped"]) {
      expect(runState({ name: "x", status: "completed", conclusion })).toBe("success");
    }
    expect(runState({ name: "x", status: "in_progress", conclusion: null })).toBe("pending");
  });
  it("turns failed suites without runs into failures", () => {
    const failed = suiteFailures([
      { status: "completed", conclusion: "startup_failure", app: "github-actions" },
      { status: "completed", conclusion: "success", app: "other" },
      { status: "queued", conclusion: null, app: "third" },
    ]);
    expect(failed).toEqual([{ name: "suite:github-actions", state: "failure" }]);
    expect(summarize(failed.map((f) => f.state))).toBe("failure");
  });
  it("without required checks every check counts", () => {
    const snap = { ciState: "success" as const, checks: checks(["a", "success"]) };
    expect(effectiveCi(snap, [])).toBe("success");
    expect(effectiveCi({ ciState: "none", checks: [] }, [])).toBe("none");
  });
  it("a missing required check is pending, even when others are green", () => {
    const snap = { ciState: "success" as const, checks: checks(["lint", "success"]) };
    expect(effectiveCi(snap, ["lint", "test"])).toBe("pending");
    expect(effectiveCi({ ciState: "none", checks: [] }, ["test"])).toBe("pending");
  });
  it("required checks decide: success, failure, pending", () => {
    const all = { ciState: "success" as const, checks: checks(["lint", "success"], ["test", "success"]) };
    expect(effectiveCi(all, ["lint", "test"])).toBe("success");
    const failed = { ciState: "failure" as const, checks: checks(["lint", "success"], ["test", "failure"]) };
    expect(effectiveCi(failed, ["lint", "test"])).toBe("failure");
    const running = { ciState: "pending" as const, checks: checks(["lint", "success"], ["test", "pending"]) };
    expect(effectiveCi(running, ["lint", "test"])).toBe("pending");
  });
  it("ignores non-required failures when required checks are set", () => {
    const snap = { ciState: "failure" as const, checks: checks(["lint", "success"], ["flaky", "failure"]) };
    expect(effectiveCi(snap, ["lint"])).toBe("success");
  });
  it("ciOptional only applies when no required checks are configured", () => {
    expect(ciGreen("none", true, [])).toBe(true);
    expect(ciGreen("none", false, [])).toBe(false);
    expect(ciGreen("none", true, ["test"])).toBe(false);
    expect(ciGreen("pending", true, [])).toBe(false);
  });
  it("failure events list the failing checks with details", () => {
    const base = createFakeGithub().pr;
    const snap = {
      ...base,
      ciState: "failure" as const,
      checks: [
        { name: "lint", state: "success" as const },
        { name: "ci/sim", state: "failure" as const, detail: "CHANGELOG.md has no entry for: negate" },
        { name: "build", state: "failure" as const },
      ],
    };
    expect(failedSummary(snap)).toBe("ci/sim (CHANGELOG.md has no entry for: negate); build");
    expect(eventsFromSnapshot("o/p", snap, false)[0]?.payload).toMatchObject({
      failed: "ci/sim (CHANGELOG.md has no entry for: negate); build",
    });
    expect(withEffectiveCi(snap, ["build"]).checks.map((c) => c.name)).toEqual(["build"]);
    expect(detailOf("failure", " boom ")).toBe("failure: boom");
    expect(detailOf("timed_out", null)).toBe("timed_out");
    expect(detailOf(null, "x")).toBe("x");
  });
  it("collects runs, failed suites and statuses and splits out the review status", () => {
    const got = collectChecks(
      [
        { name: "build", status: "completed", conclusion: "success", id: 1, completed_at: "2026-12-03T10:00:00Z" },
        { name: "arise/review", status: "completed", conclusion: "success", id: 2, completed_at: "2026-12-03T10:00:00Z" },
        { name: "test", status: "completed", conclusion: "failure", title: "2 failed", id: 3, completed_at: "2026-12-03T10:00:00Z" },
        { name: "slow", status: "queued", conclusion: null, id: 4, completed_at: null },
      ],
      [{ status: "completed", conclusion: "startup_failure", app: "github-actions" }],
      [
        { context: "arise/review", state: "success", description: null },
        { context: "ci/sim", state: "failure", description: "no changelog" },
        { context: "ci/other", state: "success", description: null },
      ],
      "arise/review",
    );
    expect(got.reviewOk).toBe(true);
    expect(got.checks).toEqual([
      { name: "build", state: "success", id: 1, completedAt: "2026-12-03T10:00:00Z" },
      { name: "test", state: "failure", detail: "failure: 2 failed", id: 3, completedAt: "2026-12-03T10:00:00Z" },
      { name: "slow", state: "pending", id: 4, completedAt: null },
      { name: "suite:github-actions", state: "failure" },
      { name: "ci/sim", state: "failure", detail: "no changelog" },
      { name: "ci/other", state: "success" },
    ]);
  });
  it("withEffectiveCi feeds events", () => {
    const base = createFakeGithub().pr;
    const snap = withEffectiveCi({ ...base, ciState: "success", checks: checks(["lint", "success"]) }, ["lint", "test"]);
    expect(eventsFromSnapshot("o/p", snap, true)).toEqual([]);
    const failing = withEffectiveCi({ ...base, ciState: "failure", checks: checks(["test", "failure"]) }, ["test"]);
    expect(eventsFromSnapshot("o/p", failing, false)[0]?.payload).toMatchObject({ state: "failure" });
  });
});

describe("pull request body", () => {
  it("keeps a short plan whole and appends the quest id", () => {
    expect(prBody("Add x", "1. do a\n2. do b", "q-1")).toBe("Add x\n\n1. do a\n2. do b\n\nQuest q-1");
  });
  it("caps long plans on a paragraph boundary", () => {
    const plan = Array.from({ length: 200 }, (_, i) => `step ${i} ${"x".repeat(40)}`).join("\n\n");
    const body = prBody("T", plan, "q-2");
    expect(body.length).toBeLessThan(PR_BODY_LIMIT + 100);
    expect(body.endsWith("\n\n...\n\nQuest q-2")).toBe(true);
    expect(body).toContain("step 0 ");
    expect(body).not.toContain("step 150 ");
  });
});
