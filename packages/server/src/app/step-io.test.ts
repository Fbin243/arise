import { expect, test } from "bun:test";
import { questSteps } from "./quest-steps.js";
import { MAX_STEP_IO_CHARS, ioText } from "./step-io.js";
import { setup } from "./test-support.js";

test("io text skips empty values, keeps strings and pretty prints objects", () => {
  expect(ioText(undefined)).toBeNull();
  expect(ioText(null)).toBeNull();
  expect(ioText("")).toBeNull();
  expect(ioText({})).toBeNull();
  expect(ioText("plain")).toBe("plain");
  expect(ioText({ a: 1 })).toBe('{\n  "a": 1\n}');
});

test("io text truncates long values", () => {
  const text = ioText("x".repeat(MAX_STEP_IO_CHARS + 10));
  expect(text?.length).toBe(MAX_STEP_IO_CHARS + 2);
  expect(text?.endsWith("\n…")).toBe(true);
});

test("non-agent steps expose their rendered input and recorded outputs once started", async () => {
  const { engine, rt } = setup({}, undefined, {
    "pipelines/io.yaml":
      "steps:\n  - id: first\n    uses: script\n    with: { shell: 'exit 1 # {{ facts.name }}' }\n  - id: gate\n    uses: approval\n    with: { message: Review }\n    needs: [first]\n  - id: second\n    uses: script\n    with: { shell: b }\n    needs: [gate]\n",
  });
  try {
    const id = rt.dispatcher.quest(rt.id, "io", "io");
    await rt.dispatcher.idle();
    engine.store.facts.set(id, "name", "arise");
    engine.store.outputs.set(id, "first", { attempt: 1, field: "count", value: 2 });
    engine.store.steps.set(id, "orphan", "success", "removed");
    engine.store.outputs.set(id, "orphan", { attempt: 1, field: "note", value: "kept" });
    const rows = questSteps(engine, id);
    expect(rows.find((row) => row.id === "first")).toMatchObject({
      input: '{\n  "shell": "exit 1 # arise"\n}',
      outputs: '{\n  "summary": "all green",\n  "count": 2\n}',
    });
    expect(rows.find((row) => row.id === "gate")?.input).toBe('{\n  "message": "Review"\n}');
    expect(rows.find((row) => row.id === "second")).toMatchObject({ input: null, outputs: null });
    expect(rows.find((row) => row.id === "orphan")).toMatchObject({ input: null, outputs: '{\n  "note": "kept"\n}' });
  } finally {
    engine.close();
  }
});
