import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { eventPayloadProblem, loadEventDecls } from "./event-files.js";

const FOO = [
  "schema:",
  "  type: object",
  "  required: [id]",
  "  additionalProperties: false",
  "  properties:",
  "    id: { type: string }",
  "",
].join("\n");

test("loads events/<name>.yaml, later layers win, and invalid files are skipped", () => {
  const user = tree({
    "config.yaml": "configVersion: 1\n",
    "events/foo.bar.yaml": FOO,
    "events/broken.yaml": "schema: { type: string }\n",
    "events/other.yaml": `id: mismatch\n${FOO}`,
    "events/.scratch.yaml": "[",
  });
  const project = tree({
    "config.yaml": "configVersion: 1\n",
    "events/foo.bar.yaml": "schema:\n  type: object\n  properties:\n    n: { type: number }\n",
  });
  const decls = loadEventDecls([
    { dir: user, source: "user" },
    { dir: project, source: "project" },
  ]);
  expect([...decls.keys()]).toEqual(["foo.bar"]);
  const foo = decls.get("foo.bar");
  if (foo === undefined) throw new Error("foo.bar");
  expect(eventPayloadProblem(foo, { n: 1 })).toBeNull();
  expect(eventPayloadProblem(foo, { n: "x" })).toContain("n:");
  expect(loadEventDecls([{ dir: user, source: "user" }]).get("foo.bar")?.key).toBeUndefined();
  const problems: string[] = [];
  expect([...loadEventDecls([{ dir: user, source: "user" }], problems).keys()]).toEqual(["foo.bar"]);
  expect(problems).toHaveLength(2);
  expect(problems.join("\n")).toContain('id "mismatch" must match the file name "other"');
});

test("a declared payload schema reports the failing field", () => {
  const dir = tree({ "config.yaml": "configVersion: 1\n", "events/foo.bar.yaml": `key: id\n${FOO}` });
  const decl = loadEventDecls([{ dir, source: "user" }]).get("foo.bar");
  if (decl === undefined) throw new Error("foo.bar");
  expect(decl.key).toBe("id");
  expect(eventPayloadProblem(decl, { id: "a" })).toBeNull();
  expect(eventPayloadProblem(decl, {})).toContain("id");
  expect(eventPayloadProblem(decl, { id: "a", extra: 1 })).toContain("extra");
});
