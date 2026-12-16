import { describe, expect, it } from "bun:test";
import { CHANGES, DIRECT, makeHarness } from "./harness.js";

const STEPS = ["plan", "implement", "verify", "review-diff", "review", "pr", "fix", "fix-push", "ci", "merge"];

describe("code-quest end to end", () => {
  it("runs from plan to merge once CI is green", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).lane).toBe("waiting");
    expect(h.engine.store.facts.get(id, "pr.number")).toBe(1);
    expect(h.engine.automation.watches.records.list({ questId: id, status: "active" }).map((j) => j.key)).toEqual([`quest:${id}:ci`]);
    h.gh.pr.ciState = "success";
    await h.pollNow();
    expect(Object.keys(h.status(id))).toEqual(STEPS);
    expect(Object.values(h.status(id)).every((s) => s === "success")).toBe(true);
    expect(h.gh.calls).toContain("merge");
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("done");
    expect(h.engine.automation.watches.records.list({ questId: id, status: "active" })).toEqual([]);
  });

  it("puts the test evidence in the pull request body", async () => {
    const h = await makeHarness({ evidence: "ran bun test: 12 passed" });
    await h.questId();
    expect(h.gh.bodies).toHaveLength(1);
    expect(h.gh.bodies[0]).toContain("## Test evidence");
    expect(h.gh.bodies[0]).toContain("ran bun test: 12 passed");
  });

  it("blocks for a human instead of opening a pull request without test evidence", async () => {
    const h = await makeHarness({ evidence: "" });
    const id = await h.questId();
    expect(h.gh.calls).not.toContain("openPr");
    expect(h.engine.store.quests.must(id).needs_human_reason).toContain("no test evidence");
  });

  it("keeps waiting while a required check is missing, merges once it succeeds", async () => {
    const h = await makeHarness({ config: `${DIRECT}  github:\n    merge:\n      requiredChecks: [lint, test]\n` });
    const id = await h.questId();
    h.gh.pr.ciState = "success";
    h.gh.pr.checks = [{ name: "lint", state: "success" }];
    await h.pollNow();
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.gh.calls).not.toContain("merge");
    h.gh.pr.checks = [
      { name: "lint", state: "success" },
      { name: "test", state: "success" },
    ];
    await h.pollNow();
    expect(h.status(id)["merge"]).toBe("success");
    expect(h.gh.calls).toContain("merge");
  });

  it("sends the implementer to fix a required check that fails", async () => {
    const h = await makeHarness({ config: `${DIRECT}  github:\n    merge:\n      requiredChecks: [test]\n` });
    await h.questId();
    h.gh.pr.ciState = "success";
    h.gh.pr.checks = [{ name: "test", state: "failure" }];
    await h.pollNow();
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);
    expect(h.gh.calls).not.toContain("merge");
  });

  it("carries the review approval to commits pushed by the quest after the PR opened", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    h.gh.calls.length = 0;
    h.gh.pr.approved = false;
    h.gh.pr.headSha = "sha2";
    h.gh.pr.ciState = "success";
    await h.pollNow();
    expect(h.gh.calls).toContain("check");
    expect(h.status(id)["merge"]).toBe("success");
    expect(h.engine.store.questEvents.list(id).some((e) => e.kind === "review_carried")).toBe(true);
  });

  it("does not carry approval while changes are requested and parks for a human", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    h.gh.pr.approved = false;
    h.gh.pr.changesRequested = true;
    h.gh.pr.headSha = "sha2";
    h.gh.pr.ciState = "success";
    await h.pollNow();
    expect(h.status(id)["ci"]).toBe("wait");
    const observed = h.engine.store.events.bus(["github.ci.finished"], 0).at(-1);
    if (observed === undefined) throw new Error("missing CI observation");
    h.engine.bus.emit(observed.name, observed.payload, { key: `after-repair:${id}`, source: "provider-observation" });
    await h.settle();
    expect(h.gh.calls).not.toContain("merge");
    expect(h.engine.store.quests.must(id).needs_human).toBe(1);
  });

  it("a retry after a denied merge completes the wait on the unchanged green CI", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    h.gh.pr.ciState = "success";
    h.gh.pr.approved = false;
    h.gh.pr.changesRequested = true;
    await h.pollNow();
    expect(h.status(id)["ci"]).toBe("wait");
    const observed = h.engine.store.events.bus(["github.ci.finished"], 0).at(-1);
    if (observed === undefined) throw new Error("missing CI observation");
    h.engine.bus.emit(observed.name, observed.payload, { key: `after-repair:${id}`, source: "provider-observation" });
    await h.settle();
    expect(h.engine.store.quests.must(id).needs_human).toBe(1);
    h.gh.pr.approved = true;
    h.gh.pr.changesRequested = false;
    h.engine.commands.restart(id);
    await h.settle();
    await h.pollNow();
    expect(h.status(id)["merge"]).toBe("success");
    expect(h.gh.calls).toContain("merge");
  });

  it("loops back to the implementer when verification fails", async () => {
    const h = await makeHarness({ shellResults: [false, true] });
    const id = await h.questId();
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);
    expect(h.engine.store.quests.must(id).fix_loops).toBe(1);
  });

  it("parks in the penalty zone when fix loops run out", async () => {
    const h = await makeHarness({ shellResults: [false, false, false, false, false] });
    const id = await h.questId();
    const q = h.engine.store.quests.must(id);
    expect(q.needs_human).toBe(1);
    expect(q.needs_human_reason).toBe("verify failed after max fix loops");
  });

  it("blocks auto-merge on protected paths", async () => {
    const h = await makeHarness({ prFiles: [{ path: ".github/ci.yml", additions: 1, deletions: 0 }] });
    const id = await h.questId();
    h.gh.pr.ciState = "success";
    await h.pollNow();
    expect(h.engine.store.quests.must(id).needs_human).toBe(1);
    expect(h.gh.calls).not.toContain("merge");
  });

  it("fixes once per failing sha and waits for the next result", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    h.gh.pr.ciState = "failure";
    await h.pollNow();
    await h.pollNow();
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);
    expect(h.fake.calls).toContain("ws:push");
    expect(h.status(id)["ci"]).toBe("wait");
    h.gh.pr.headSha = "sha2";
    h.gh.pr.ciState = "success";
    await h.pollNow();
    expect(h.status(id)["merge"]).toBe("success");
  });

  it("resolves the CI wait once for each failed completion on the same head", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    const watchKey = `quest:${id}:ci`;
    expect(h.engine.store.watches.byKey(watchKey)).toMatchObject({ watcherId: "github.pr-status", status: "active" });
    const failures = () => h.engine.store.transitions.list(id).filter((t) => t.stepId === "ci" && t.event === "outcome:fail");
    const failed = { name: "test", state: "failure" as const, id: 41, completedAt: "2026-12-03T10:00:00Z" };
    h.gh.pr.ciState = "failure";
    h.gh.pr.checks = [failed];
    await h.pollNow();
    expect(failures()).toHaveLength(1);
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
    expect(h.engine.store.facts.get(id, "pr.headSha")).toBe("sha1");
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);

    await h.pollNow();
    expect(failures()).toHaveLength(1);
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);

    h.gh.pr.checks = [{ ...failed, completedAt: "2026-12-03T10:01:00Z" }];
    await h.pollNow();
    expect(failures()).toHaveLength(2);
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
    expect(h.engine.store.facts.get(id, "pr.headSha")).toBe("sha1");
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(3);
  });

  it("does not wake CI for an older failure while a newer check is retrying", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    const older = { name: "lint", state: "failure" as const, id: 41, completedAt: "2026-12-03T10:00:00Z" };
    const newer = { name: "test", state: "failure" as const, id: 42, completedAt: "2026-12-03T10:01:00Z" };
    const failures = () => h.engine.store.transitions.list(id).filter((t) => t.stepId === "ci" && t.event === "outcome:fail");
    h.gh.pr.ciState = "failure";
    h.gh.pr.checks = [older, newer];
    await h.pollNow();
    expect(failures()).toHaveLength(1);
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.engine.store.watches.byKey(`quest:${id}:ci`)?.state).toMatchObject({ completion: { failure: { id: 42 } } });

    h.gh.pr.checks = [older, { ...newer, id: 43, state: "pending", completedAt: null }];
    await h.pollNow();
    expect(failures()).toHaveLength(1);
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.engine.store.watches.byKey(`quest:${id}:ci`)).toMatchObject({ status: "active" });
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(2);

    h.gh.pr.checks = [older, { ...newer, id: 43, completedAt: "2026-12-03T10:02:00Z" }];
    await h.pollNow();
    expect(failures()).toHaveLength(2);
    expect(h.status(id)["ci"]).toBe("wait");
    expect(h.fake.calls.filter((c) => c === "agent:implementer")).toHaveLength(3);
  });

  it("nudges the implementer when changes are requested", async () => {
    const h = await makeHarness();
    await h.questId();
    h.gh.pr.changesRequested = true;
    await h.pollNow();
    const impl = h.fake.prompts.filter((p) => p.agent === "implementer").at(-1);
    expect(impl?.prompt).toContain("github.review.changes");
  });

  it("hands a steer message to the implementer while waiting", async () => {
    const h = await makeHarness();
    const id = await h.questId();
    await h.engine.commands.message(id, "also add docs");
    await h.settle();
    expect(h.fake.prompts.some((p) => p.agent === "implementer" && p.prompt.includes("quest.steer: also add docs"))).toBe(true);
  });

  it("stops at an empty branch and resumes with guidance", async () => {
    const h = await makeHarness({ aheadCounts: [0] });
    const id = await h.questId();
    expect(h.engine.store.quests.must(id).needs_human_reason).toContain("no changes produced");
    expect(h.gh.calls).not.toContain("openPr");
    await h.engine.commands.message(id, "touch src/index.js");
    await h.settle();
    expect(h.fake.prompts.filter((p) => p.agent === "implementer").at(-1)?.prompt).toBe("User guidance: touch src/index.js");
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
  });

  it("rebase conflicts and the stop file block the quest", async () => {
    const a = await makeHarness({ publishConflict: true });
    const ida = await a.questId();
    expect(a.engine.store.quests.must(ida).needs_human_reason).toBe("rebase conflict");
    const b = await makeHarness({ stop: true });
    const idb = await b.questId();
    expect(b.engine.store.quests.must(idb).needs_human_reason).toBe("STOP file present");
  });

  it("agent errors and requests for input notify", async () => {
    const a = await makeHarness({ throwOnAgent: "implementer" });
    const ida = await a.questId();
    expect(a.engine.store.quests.must(ida).needs_human_reason).toBe("error: implementer crashed");
    const b = await makeHarness({ needsInputAgents: ["implementer"] });
    await b.questId();
    expect(b.fake.notes.filter((n) => n.kind === "needs_human").map((n) => n.text)).toEqual(["implementer needs input"]);
  });

  it("a review that asks for changes loops and exhausts", async () => {
    const h = await makeHarness({ fallback: { reviewer: CHANGES } });
    const id = await h.questId();
    expect(h.engine.store.quests.must(id).needs_human_reason).toBe("review loop limit exceeded");
  });
});

describe("code-quest planning", () => {
  const AUTO = "configVersion: 1\nmodules:\n  code:\n    plan:\n      mode: auto\n      maxRevisionRounds: 1\n";

  it("asks questions, takes answers, waits for approval then implements", async () => {
    const h = await makeHarness({
      config: "configVersion: 1\nmodules:\n  code:\n    plan:\n      mode: grill\n",
      replies: { planner: ["QUESTIONS:\n1. Which db?\nRecommended: sqlite", "PLAN: use sqlite\n1. do it"] },
    });
    const id = await h.questId();
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("awaiting_answers");
    expect(h.fake.notes.at(-1)?.kind).toBe("question");
    expect(h.fake.calls).not.toContain("agent:implementer");
    await h.engine.commands.decide(id, "accept");
    await h.settle();
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("awaiting_answers");
    expect(h.engine.store.facts.get(id, "plan.state")).toBe("approval");
    expect(h.engine.store.facts.get(id, "plan.text")).toContain("use sqlite");
    expect(h.fake.calls).not.toContain("agent:implementer");
    await h.engine.commands.decide(id, "approve");
    await h.settle();
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
    expect(h.fake.calls).toContain("agent:implementer");
  });

  it("revises on feedback and caps revisions", async () => {
    const h = await makeHarness({ config: AUTO, replies: { planner: ["PLAN: v1", "PLAN: v2"] } });
    const id = await h.questId();
    expect(h.engine.store.facts.get(id, "plan.text")).toBe("v1");
    await h.engine.commands.signal(id, { kind: "message", text: "smaller" });
    await h.settle();
    expect(h.engine.store.facts.get(id, "plan.text")).toBe("v2");
    await expect(h.engine.commands.signal(id, { kind: "message", text: "again" })).rejects.toThrow("revision limit");
  });

  it("direct mode from quest facts skips questions and approval", async () => {
    const h = await makeHarness({ config: AUTO });
    const id = await h.questId("x", { "plan.mode": "direct" });
    expect(h.engine.store.quests.must(id).stage).toBe("ci_wait");
  });

  it("waiting for the user does not consume the time budget", async () => {
    const h = await makeHarness({ config: AUTO, replies: { planner: ["PLAN: v1"] } });
    const id = await h.questId();
    h.engine.store.quests.patch(id, { wait_since: Date.now() - 3_600_000, started_at: Date.now() - 3_600_000 });
    await h.engine.commands.decide(id, "approve");
    await h.settle();
    expect(Date.now() - (h.engine.store.quests.must(id).started_at ?? 0)).toBeLessThan(60_000);
  });

  it("recovery keeps quests waiting on the user parked", async () => {
    const h = await makeHarness({
      config: "configVersion: 1\nmodules:\n  code:\n    plan:\n      mode: grill\n",
      replies: { planner: ["QUESTIONS:\n1. q?\nRecommended: a"] },
    });
    const id = await h.questId();
    await h.engine.recover();
    expect(h.engine.store.quests.must(id).needs_human).toBe(0);
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("awaiting_answers");
  });
});

describe("github integration events", () => {
  it("a merged pull request completes the wait without merging again", async () => {
    const h = await makeHarness({ config: DIRECT });
    const id = await h.questId();
    h.gh.pr.merged = true;
    await h.pollNow();
    expect(h.status(id)["ci"]).toBe("success");
    expect(h.gh.calls).not.toContain("merge");
  });
});
