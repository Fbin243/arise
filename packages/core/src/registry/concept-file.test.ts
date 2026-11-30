import { expect, test } from "bun:test";
import { join } from "node:path";
import { tree } from "../test-support.js";
import { ConceptFileError, parseGuardrail, readActionFile, readEventSchema, readGuardrail } from "./concept-file.js";

test("reads action, event and guardrail files against their schemas", () => {
  const dir = tree({
    "config.yaml": "configVersion: 1\n",
    "actions/demo.echo.yaml":
      "description: echo\nrun: scripts/echo.py\nwith: { type: object, properties: { text: { type: string } } }\noutputs: { type: object, properties: {} }\n",
    "events/x.y.yaml": "schema: { type: object, properties: { id: { type: string } } }\nkey: id\n",
    "guardrails/g.yaml": "on: [beforeAgent]\nrun: scripts/g.py\n",
  });
  expect(readActionFile(join(dir, "actions/demo.echo.yaml")).ok).toBe(true);
  expect(readEventSchema(join(dir, "events/x.y.yaml")).ok).toBe(true);
  expect(readGuardrail(join(dir, "guardrails/g.yaml")).ok).toBe(true);
  const bad = readActionFile(join(dir, "actions/demo.echo.yaml"));
  expect(bad.ok).toBe(true);
});

test("rejects an invalid JSON Schema in with", () => {
  const dir = tree({
    "config.yaml": "configVersion: 1\n",
    "actions/bad.echo.yaml": "run: scripts/echo.py\nwith: { type: string }\noutputs: { type: object }\n",
  });
  const read = readActionFile(join(dir, "actions/bad.echo.yaml"));
  expect(read.ok).toBe(false);
  const empty = tree({ "config.yaml": "configVersion: 1\n", "actions/x.y.yaml": "[]\n" });
  expect(readActionFile(join(empty, "actions/x.y.yaml")).ok).toBe(false);
  const broken = tree({ "config.yaml": "configVersion: 1\n", "guardrails/g.yaml": "on: [\n" });
  expect(readGuardrail(join(broken, "guardrails/g.yaml")).ok).toBe(false);
  const v1 = tree({
    "config.yaml": "configVersion: 1\n",
    "actions/demo.echo.yaml": "run: scripts/echo.py\nwith: { type: object }\noutputs: { type: object }\n",
  });
  expect(readActionFile(join(v1, "actions/demo.echo.yaml")).ok).toBe(true);
  const err = new ConceptFileError([{ file: "a.yaml", line: 1, col: 1, path: "", message: "nope" }]);
  expect(err.message).toContain("a.yaml:1:1");
});

test("parses guardrail text without touching the filesystem and reports positioned problems", () => {
  const good = parseGuardrail("guardrails/g.yaml", "on: [afterAgent]\nrun: scripts/g.py\n");
  expect(good.ok).toBe(true);
  const bad = parseGuardrail("guardrails/g.yaml", "on: []\nrun: scripts/g.py\n");
  expect(bad.ok).toBe(false);
  expect(parseGuardrail("guardrails/g.yaml", "- a\n").ok).toBe(false);
  expect(parseGuardrail("guardrails/g.yaml", "on: [\n").ok).toBe(false);
});
