import { expect, test } from "bun:test";
import { parse } from "yaml";
import { readStep, updateStep } from "./yaml-steps";

const first = "  - uses: script # inline\n    'id': \"pre\\u0070\"\n";
const last = "  - id: 'finish'\n    needs: [prep]\n";
const heading = "unrelated:\n  steps:\n    - id: prep\nsteps: # header\n  # before first\n";
const between = "\n  # before last\n";
const tail = "  # after last\nother: unchanged\n";
const raw = heading + first + between + last + tail;

function source(text: string, id: string) {
  const result = readStep(text, id);
  if ("problem" in result) throw new Error(result.problem);
  return result.value;
}

test("finds reordered and quoted keys and ids only in the top-level sequence", () => {
  expect(readStep(raw, "prep")).toEqual({ value: { id: "prep", text: first } });
  expect(readStep(raw, "finish")).toEqual({ value: { id: "finish", text: last } });
  expect(readStep(raw, "nope")).toEqual({ problem: "Step nope is missing from the draft." });
  const changed = "  - uses: agent # inline\n    # note inside step\n    id: 'prep'\n";
  expect(updateStep(raw, source(raw, "prep"), changed)).toEqual({ value: heading + changed + between + last + tail });
});

test("keeps block scalar content, trailing sibling comments and CRLF line endings", () => {
  const block = "  - id: prep\n    with:\n      prompt: |+\n        hello\n\n        world\n\n";
  const draft = (heading + block + between.slice(1) + last + tail).replaceAll("\n", "\r\n");
  const step = source(draft, "prep");
  expect(step.text).toBe(block);
  expect(updateStep(draft, step, step.text)).toEqual({ value: draft });
  expect(updateStep(draft, step, step.text.replace("hello", "goodbye"))).toEqual({ value: draft.replace("hello", "goodbye") });
});

test.each([
  "[broken",
  "  - uses: script\n",
  "  - id: prep\n    id: again\n",
  "  - id: finish\n",
  "  - id: ''\n",
  "  - id: prep\n  - id: intruder\n",
  "  - id: prep\nother: injected\n",
  "---\n  - id: prep\n",
])("rejects unsafe replacement %p", (replacement) => {
  expect(updateStep(raw, source(raw, "prep"), replacement)).toHaveProperty("problem");
});

test("rejects malformed drafts, invalid steps sequences, duplicate ids, and ambiguous aliases", () => {
  expect(readStep("steps: [", "prep")).toHaveProperty("problem");
  expect(readStep("steps: {id: prep}", "prep")).toHaveProperty("problem");
  expect(readStep(`${raw}steps: []\n`, "prep")).toHaveProperty("problem");
  expect(readStep("steps: [{id: prep}, {id: prep}]", "prep")).toEqual({ problem: "Step prep is ambiguous in the draft." });
  expect(readStep("steps: [&step {id: prep}, *step]", "prep")).toEqual({ problem: "Step prep is ambiguous in the draft." });
  expect(readStep("template: &step {id: prep}\nsteps: [*step]", "prep")).toHaveProperty("problem");
});

test("rejects a stale target but permits a rebase over unrelated changes and a unique rename", () => {
  const step = source(raw, "prep");
  const renamed = first.replace('"pre\\u0070"', "renamed");
  const newer = `description: new\n${raw.replace("other: unchanged", "other: changed")}`;
  expect(updateStep(newer, step, renamed)).toEqual({ value: newer.replace(first, renamed) });
  expect(updateStep(newer.replace("# inline", "# newer"), step, renamed)).toEqual({
    problem: "Step prep changed in the draft. Close and reopen the step action.",
  });
  expect(updateStep(newer.replace(first, ""), step, renamed)).toEqual({ problem: "Step prep is missing from the draft." });
  expect(updateStep(newer.replace("uses: script", "uses: other"), step, null)).toHaveProperty("problem");
});

test("deletes first and last block items without rewriting comments, dependencies or other steps", () => {
  expect(updateStep(raw, source(raw, "prep"), null)).toEqual({ value: heading + between + last + tail });
  expect(updateStep(raw, source(raw, "finish"), null)).toEqual({ value: heading + first + between + tail });
  const eof = `steps:\n${first}${last.trimEnd()}`;
  expect(updateStep(eof, source(eof, "finish"), null)).toEqual({ value: `steps:\n${first}` });
});

test("deleting the only block item leaves an empty sequence, including for indentless sequences", () => {
  const draft = heading + first + tail;
  const empty = `${heading}  []\n${tail}`;
  expect(updateStep(draft, source(draft, "prep"), null)).toEqual({ value: empty });
  expect(parse(empty)).toEqual({ unrelated: { steps: [{ id: "prep" }] }, steps: [], other: "unchanged" });
  const indentless = "steps:\n- id: prep";
  expect(updateStep(indentless, source(indentless, "prep"), null)).toEqual({ value: "steps:\n []" });
});

test("edits and deletes flow items without moving comments or other items", () => {
  const flow = "steps: [{id: prep}, # keep\n {id: next}, {id: finish},] # tail\n";
  const step = source(flow, "next");
  expect(updateStep(flow, step, "{id: next, uses: agent}")).toEqual({ value: flow.replace(step.text, "{id: next, uses: agent}") });
  expect(updateStep(flow, source(flow, "prep"), null)).toEqual({ value: "steps: [ # keep\n {id: next}, {id: finish},] # tail\n" });
  expect(updateStep(flow, step, null)).toEqual({ value: "steps: [{id: prep} # keep\n , {id: finish},] # tail\n" });
  expect(updateStep(flow, source(flow, "finish"), null)).toEqual({ value: "steps: [{id: prep}, # keep\n {id: next} ,] # tail\n" });
  const only = "steps: [{id: prep},] # tail";
  expect(updateStep(only, source(only, "prep"), null)).toEqual({ value: "steps: [] # tail" });
});

test("handles inline flow maps in block sequences and anchors on either kind of item", () => {
  const block = "steps:\n  - &p {id: prep} # inline\n  # next\n  - id: finish\n";
  expect(readStep(block, "prep")).toEqual({ value: { id: "prep", text: "  - &p {id: prep} # inline\n" } });
  expect(updateStep(block, source(block, "prep"), null)).toEqual({ value: "steps:\n  # next\n  - id: finish\n" });
  const flow = "steps: [&p {id: prep}, {id: finish}]";
  expect(readStep(flow, "prep")).toEqual({ value: { id: "prep", text: "&p {id: prep}" } });
  expect(updateStep(flow, source(flow, "prep"), null)).toEqual({ value: "steps: [ {id: finish}]" });
});
