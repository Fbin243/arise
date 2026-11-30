import { expect, test } from "bun:test";
import { join } from "node:path";
import { tree } from "../test-support.js";
import { standardLayers } from "./load.js";
import { guardrailRefReport } from "./guardrail-refs.js";
import { loadRegistries } from "./validate.js";

const PIPE = "steps:\n  - id: s\n    uses: script\n    with: { shell: ok }\n";

function setup(files: Record<string, string>) {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "guardrails/good.yaml": "run: g.py\non: [beforeStep]\n",
    "guardrails/broken.yaml": "on: [\n",
    "guardrails/off.yaml": "run: g.py\non: [beforeStep]\nenabled: false\n",
    ...files,
  });
  const r = loadRegistries(standardLayers(home, null, "/nonexistent"));
  const lookup = (id: string) => (id === "ghost" ? undefined : join(home, "guardrails", `${id}.yaml`));
  return { r, lookup };
}

test("reports an unknown pipeline guardrail as a problem", () => {
  const { r, lookup } = setup({ "pipelines/p.yaml": `guardrails: [ghost]\n${PIPE}` });
  expect(guardrailRefReport({ configIds: [], softConfig: false, r }, lookup)).toEqual({
    problems: ['pipeline p: unknown guardrail "ghost"'],
    warnings: [],
  });
});

test("reports an unknown agent guardrail as a problem", () => {
  const { r, lookup } = setup({ "agents/a.yaml": "model: p/m\nguardrails: [ghost]\n" });
  expect(guardrailRefReport({ configIds: [], softConfig: false, r }, lookup).problems).toEqual(['agent a: unknown guardrail "ghost"']);
});

test("accepts a valid guardrail and ignores disabled entries", () => {
  const { r, lookup } = setup({
    "pipelines/p.yaml": `guardrails: [good, good]\n${PIPE}`,
    "pipelines/q.yaml": `enabled: false\nguardrails: [ghost]\n${PIPE}`,
  });
  expect(guardrailRefReport({ configIds: ["good"], softConfig: false, r }, lookup)).toEqual({ problems: [], warnings: [] });
});

test("reports a file that fails its schema", () => {
  const { r, lookup } = setup({ "pipelines/p.yaml": `guardrails: [broken]\n${PIPE}` });
  const report = guardrailRefReport({ configIds: [], softConfig: false, r }, lookup);
  expect(report.problems).toHaveLength(1);
  expect(report.problems[0]).toContain('pipeline p: invalid guardrail "broken"');
});

test("warns about a disabled guardrail", () => {
  const { r, lookup } = setup({ "pipelines/p.yaml": `guardrails: [off]\n${PIPE}` });
  const report = guardrailRefReport({ configIds: [], softConfig: false, r }, lookup);
  expect(report.problems).toEqual([]);
  expect(report.warnings).toEqual(['pipeline p: guardrail "off" is disabled and is skipped']);
});

test("turns a throwing lookup into a problem", () => {
  const { r } = setup({ "pipelines/p.yaml": `guardrails: [x]\n${PIPE}` });
  const report = guardrailRefReport({ configIds: [], softConfig: false, r }, () => {
    throw new Error("ambiguous");
  });
  expect(report.problems).toEqual(['pipeline p: guardrail "x": ambiguous']);
});

test("config references are warnings when soft and problems otherwise", () => {
  const { r, lookup } = setup({});
  expect(guardrailRefReport({ configIds: ["ghost"], softConfig: true, r }, lookup)).toEqual({
    problems: [],
    warnings: ['config: unknown guardrail "ghost"'],
  });
  expect(guardrailRefReport({ configIds: ["ghost"], softConfig: false, r }, lookup).problems).toEqual([
    'config: unknown guardrail "ghost"',
  ]);
});
