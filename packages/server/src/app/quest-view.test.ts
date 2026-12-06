import { expect, test } from "bun:test";
import { Store } from "@arise/core";
import type { StepRow } from "./quest-steps.js";
import { questView } from "./quest-view.js";

const gate: StepRow = {
  id: "disk-review",
  kind: "approval",
  stage: "review",
  bot: null,
  needs: [],
  on: {},
  status: "wait",
  attempts: 2,
  detail: "awaiting approval",
  outputFile: null,
  enteredAt: null,
  updatedAt: null,
  loops: { fail: 0, revise: 0, timeout: 0 },
  retries: 0,
  resumes: 0,
  timeoutMin: null,
  maxWaitMin: null,
};

test.each([
  { scenario: "current request", times: [10, 20], other: undefined, expected: "Checks passed.\nDisk warning." },
  { scenario: "earlier attempt", times: [21, 30], other: undefined, expected: gate.id },
  { scenario: "missing attempt timestamp", times: [null, 20], other: undefined, expected: gate.id },
  { scenario: "overlapping attempt", times: [10, 20], other: { status: "success", enteredAt: 20, updatedAt: 30 }, expected: gate.id },
  { scenario: "concurrent running gate", times: [10, 20], other: { status: "running", enteredAt: 21, updatedAt: 30 }, expected: gate.id },
] satisfies { scenario: string; times: [number | null, number]; other?: Partial<StepRow> | undefined; expected: string }[])(
  "summarizes an approval with $scenario",
  ({ times: [enteredAt, updatedAt], other, expected }) => {
    const store = new Store();
    try {
      const id = "lab";
      store.quests.insert({ id, repoId: null, title: "Lab report", prompt: "Review checks", pipeline: "lab", at: 1 });
      store.questEvents.add(id, "approval_requested", "Checks passed.\nDisk warning.");
      const event = store.questEvents.list(id)[0];
      if (event === undefined) throw new Error("Missing request fixture");
      const from = event.ts - 20;
      const steps = [{ ...gate, enteredAt: enteredAt === null ? null : from + enteredAt, updatedAt: from + updatedAt }];
      if (other !== undefined)
        steps.push({ ...gate, id: "other", ...other, enteredAt: from + (other.enteredAt ?? 0), updatedAt: from + (other.updatedAt ?? 0) });
      const summary = questView(
        store,
        () => ({ approvalWait: true, runningStep: false, stepsComplete: false, waiting: true }),
        () => steps,
        store.quests.must(id),
      );
      expect(summary.approvalRequest).toBe(expected);
    } finally {
      store.close();
    }
  },
);
